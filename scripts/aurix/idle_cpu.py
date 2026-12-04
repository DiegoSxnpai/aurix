"""Measure what idle AURIX costs the browser.

Usage:
    python scripts/aurix/idle_cpu.py BASE_URL [SECONDS]

Measures, one after another and each over SECONDS: a blank page (the floor),
Home with Full effects, Home with Minimal effects, Home with reduced motion,
and Conversations (no Core on screen; the title bar's presence dot is CSS).
For each it sums the CPU time of every browser process and reads main-thread
time, layouts, style recalculations, animation frames and running animations
from the Chrome DevTools Protocol. Live telemetry stays on.

Set CHROMIUM to a browser executable to use instead of Playwright's own.
Headless Chromium on a machine without a usable GPU draws WebGL in software
(SwiftShader), so the Core's cost here is CPU time that a GPU-backed WebView2
spends on the graphics card instead. Main-thread time is the app's own cost.
"""

import json
import os
import sys
import time

import psutil
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip("/")
SECONDS = float(sys.argv[2]) if len(sys.argv) > 2 else 30.0
CHROMIUM = os.environ.get("CHROMIUM") or None

COUNT_RAF = (
    "window.__raf = 0; const _raf = requestAnimationFrame.bind(window);"
    "window.requestAnimationFrame = (cb) => { window.__raf++; return _raf(cb); };"
)


def browser_cpu() -> float:
    total = 0.0
    for proc in psutil.Process().children(recursive=True):
        try:
            t = proc.cpu_times()
            total += t.user + t.system
        except psutil.Error:
            pass
    return total


def settings_script(settings: dict) -> str:
    return (
        "localStorage.setItem('openjarvis-settings', "
        f"JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('openjarvis-settings') || '{{}}'), {json.dumps(settings)})));"
    )


def measure(page, url: str, settle_s: float) -> dict:
    page.goto(url)
    page.wait_for_timeout(settle_s * 1000)
    cdp = page.context.new_cdp_session(page)
    cdp.send("Performance.enable")

    def metrics():
        return {
            m["name"]: m["value"] for m in cdp.send("Performance.getMetrics")["metrics"]
        }

    page.evaluate("window.__raf = 0")
    m0, c0, t0 = metrics(), browser_cpu(), time.monotonic()
    page.wait_for_timeout(SECONDS * 1000)
    m1, c1, t1 = metrics(), browser_cpu(), time.monotonic()
    dt = t1 - t0
    return {
        "cpu": 100 * (c1 - c0) / dt,
        "main_thread": 100 * (m1["TaskDuration"] - m0["TaskDuration"]) / dt,
        "layouts": m1["LayoutCount"] - m0["LayoutCount"],
        "styles": m1["RecalcStyleCount"] - m0["RecalcStyleCount"],
        "raf_per_s": page.evaluate("window.__raf") / dt,
        "animations": page.evaluate(
            "document.getAnimations().filter(a => a.playState === 'running').length"
        ),
        "core": page.evaluate("window.__aurixCore ? {...window.__aurixCore} : null"),
    }


VIEWS = [
    ("blank page", "about:blank", {}, None),
    ("Home, Full effects", "/", {"effects": "full", "motion": "system"}, None),
    ("Home, Minimal effects", "/", {"effects": "minimal", "motion": "system"}, None),
    ("Home, reduced motion", "/", {"effects": "full", "motion": "reduced"}, None),
    ("Conversations", "/conversations", {"effects": "full", "motion": "system"}, None),
]

results = {}
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM,
        headless=True,
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    )
    for name, path, settings, _ in VIEWS:
        ctx = browser.new_context(viewport={"width": 1440, "height": 900})
        ctx.add_init_script(COUNT_RAF)
        if settings:
            ctx.add_init_script(settings_script(settings))
        page = ctx.new_page()
        url = path if path.startswith("about:") else f"{BASE}{path}"
        results[name] = measure(page, url, 2 if path.startswith("about:") else 8)
        ctx.close()
    browser.close()

print(f"window: {SECONDS:.0f} s per view")
for name, r in results.items():
    core = r["core"]
    core_txt = (
        f", Core {core['renderer']} {core['particles']} particles, cap {core['cap']} fps, "
        f"{'running' if core['running'] else 'stopped'}"
        if core
        else ""
    )
    print(
        f"{name:24s} {r['cpu']:6.1f} % of one core, main thread {r['main_thread']:4.1f} %, "
        f"{r['raf_per_s']:4.1f} frames/s, layouts {r['layouts']:.0f}, style recalcs {r['styles']:.0f}, "
        f"CSS animations {r['animations']}{core_txt}"
    )
