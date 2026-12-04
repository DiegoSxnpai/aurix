"""Measure what the idle HUD costs the browser.

Usage:
    python scripts/jarvis/idle_cpu.py BASE_URL [SECONDS]

Opens the HUD with the first-run dialog dismissed, lets it settle, then sums
the CPU time of every browser process over the window (live telemetry stays
on: that is the only periodic work the idle HUD does). Also reports main-thread
time, layouts, style recalculations, animation frames and running animations
from the Chrome DevTools Protocol. A blank page is measured first as the floor.

Set CHROMIUM to a browser executable to use instead of Playwright's own.
Headless Chromium renders in software, so this is an upper bound for a
GPU-backed WebView2.
"""

import os
import sys
import time

import psutil
from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip("/")
SECONDS = float(sys.argv[2]) if len(sys.argv) > 2 else 30.0
CHROMIUM = os.environ.get("CHROMIUM") or None

SEEN = (
    "localStorage.setItem('openjarvis-optin-seen', 'true');"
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
        "raf": page.evaluate("window.__raf"),
        "animations": page.evaluate(
            "document.getAnimations().filter(a => a.playState === 'running').length"
        ),
    }


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM, headless=True, args=["--no-sandbox"]
    )
    page = browser.new_page(viewport={"width": 1440, "height": 900})
    page.add_init_script(SEEN)
    blank = measure(page, "about:blank", 2)
    hud = measure(page, f"{BASE}/", 8)
    state = page.locator(".jv-core").first.get_attribute("data-state")
    browser.close()

print(f"window: {SECONDS:.0f} s, core state: {state}")
print(f"blank page: {blank['cpu']:5.1f} % of one core")
print(
    f"idle HUD:   {hud['cpu']:5.1f} % of one core (main thread {hud['main_thread']:.1f} %)"
)
print(
    f"  layouts {hud['layouts']:.0f}, style recalcs {hud['styles']:.0f}, "
    f"animation frames {hud['raf']}, running animations {hud['animations']}"
)
