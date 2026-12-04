"""Drive the J.A.R.V.I.S. HUD through its states with real events and screenshot each.

Usage:
    python scripts/jarvis/hud_walkthrough.py BASE_URL OUT_DIR [REPLAY_URL]

BASE_URL    a running `jarvis serve` with the built frontend, an orchestrator
            agent with tools, a local model `qwen3.5:2b` and the
            `claude-haiku-5-5` cloud model (the executing step needs a model
            that reliably calls tools).
OUT_DIR     where the PNG screenshots go.
REPLAY_URL  optional: `replay_sse.py` (a test fixture that replays a token
            stream slowly) for the responding screenshot, because the agent
            path delivers replies in one piece until Milestone 3.

Set CHROMIUM to a browser executable to use instead of Playwright's own.
The microphone is Chromium's fake capture device; nothing is played back.
"""

import json
import os
import sys

from playwright.sync_api import sync_playwright

BASE = sys.argv[1]
OUT = sys.argv[2]
STREAM_BASE = sys.argv[3] if len(sys.argv) > 3 else None
CHROMIUM = os.environ.get("CHROMIUM") or None

SETTINGS = {"speechEnabled": True, "defaultModel": "qwen3.5:2b"}

TRACK_STATES = """
window.__states = [];
new MutationObserver(() => {
  const el = document.querySelector('.jv-core');
  const st = el && el.getAttribute('data-state');
  const last = window.__states[window.__states.length - 1];
  if (st && (!last || last[1] !== st)) window.__states.push([Math.round(performance.now()), st]);
}).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-state'], childList: true });
"""

COUNT_RAF = """
window.__rafCalls = 0;
const _raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (cb) => { window.__rafCalls++; return _raf(cb); };
"""


def state(page):
    return page.locator(".jv-core").first.get_attribute("data-state")


def shot(page, name):
    page.screenshot(path=f"{OUT}/{name}.png")
    print(
        f"{name}: data-state={state(page)!r} label={page.locator('.jv-core-readout__label').first.inner_text()!r}"
    )


def wait_state(page, wanted, timeout_s):
    page.wait_for_selector(f'.jv-core[data-state="{wanted}"]', timeout=timeout_s * 1000)


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM,
        headless=True,
        args=[
            "--no-sandbox",
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
        ],
    )
    ctx = browser.new_context(
        viewport={"width": 1440, "height": 900}, permissions=["microphone"]
    )
    ctx.add_init_script(
        f"localStorage.setItem('openjarvis-settings', JSON.stringify({json.dumps(SETTINGS)}));"
        "localStorage.setItem('openjarvis-optin-seen', 'true');"
    )
    ctx.add_init_script(COUNT_RAF)
    ctx.add_init_script(TRACK_STATES)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    page.goto(f"{BASE}/")
    page.wait_for_selector(".jv-core", timeout=30_000)
    decline = page.get_by_text("Continue without sharing", exact=True)
    page.wait_for_timeout(2500)
    if decline.count():
        decline.first.click()
        page.wait_for_timeout(500)
    # Let the system stream deliver a few readings.
    page.wait_for_timeout(5000)
    shot(page, "01-idle")

    # Idle cost: animation frames and running animations over 10 s.
    page.evaluate("window.__rafCalls = 0")
    page.wait_for_timeout(10_000)
    raf = page.evaluate("window.__rafCalls")
    anims = page.evaluate(
        "document.getAnimations().filter(a => a.playState === 'running').map(a => a.animationName || a.constructor.name)"
    )
    print(
        f"idle: requestAnimationFrame calls in 10 s = {raf}; running animations = {anims}"
    )

    # LISTENING: real microphone (Chromium's fake capture device).
    mic = page.locator("button:has(svg path[d^='M5 3a3'])").first
    mic.click()
    wait_state(page, "listening", 10)
    page.wait_for_timeout(1500)
    shot(page, "02-listening")
    page.evaluate("window.__rafCalls = 0")
    page.wait_for_timeout(1000)
    print("listening: animation frames in 1 s =", page.evaluate("window.__rafCalls"))
    mic.click()
    try:
        wait_state(page, "thinking", 5)
        shot(page, "03-thinking-transcribing")
    except Exception as exc:  # transcription may finish before we look
        print("transcribing state not caught:", exc)
    page.wait_for_selector('.jv-core[data-state="idle"]', timeout=180_000)
    print("transcribed text:", repr(page.locator("textarea").first.input_value()))

    # THINKING with the tool-using agent (answers arrive in one piece).
    box = page.locator("textarea").first
    box.fill("In one short sentence: what is the capital of France?")
    box.press("Enter")
    wait_state(page, "thinking", 15)
    page.wait_for_timeout(1200)
    shot(page, "04-thinking")
    page.wait_for_selector('.jv-core[data-state="idle"]', timeout=300_000)
    page.wait_for_timeout(1000)
    shot(page, "06-idle-docked")

    # EXECUTING: Claude Haiku reliably calls the web_search tool.
    page.keyboard.press("Control+k")
    page.wait_for_timeout(1200)
    page.get_by_text("claude-haiku-5-5", exact=True).first.click()
    page.wait_for_timeout(800)
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    box.fill(
        "Use the web_search tool to find the current population of Tokyo, then answer in one sentence."
    )
    box.press("Enter")
    try:
        wait_state(page, "executing", 90)
        shot(page, "07-executing")
    except Exception as exc:
        print("executing state not reached:", exc)
    page.wait_for_selector('.jv-core[data-state="idle"]', timeout=300_000)
    print("states so far:", page.evaluate("window.__states"))

    # ERROR: the chat request fails on the network.
    page.route("**/v1/chat/completions", lambda route: route.abort("connectionrefused"))
    box.fill("This request will fail.")
    box.press("Enter")
    wait_state(page, "error", 20)
    page.wait_for_timeout(300)
    shot(page, "08-error")
    page.unroute("**/v1/chat/completions")

    # Narrow window: rail becomes a drawer.
    page.wait_for_selector('.jv-core[data-state="idle"]', timeout=15_000)
    page.set_viewport_size({"width": 980, "height": 760})
    page.wait_for_timeout(600)
    shot(page, "09-narrow")
    page.locator(".jv-hud__railtoggle").click()
    page.wait_for_timeout(500)
    page.screenshot(path=f"{OUT}/10-narrow-drawer.png")

    # Another page with the new palette.
    page.set_viewport_size({"width": 1440, "height": 900})
    page.goto(f"{BASE}/settings")
    page.wait_for_timeout(2500)
    page.screenshot(path=f"{OUT}/11-settings.png")

    # Energy and cost panel (upstream) inside the rail.
    page.goto(f"{BASE}/")
    page.wait_for_selector(".jv-core", timeout=30_000)
    page.get_by_text("Energy and cost", exact=True).first.click()
    page.wait_for_timeout(1500)
    page.screenshot(path=f"{OUT}/12-energy-panel.png")
    page.get_by_title("Close panel").first.click()

    if STREAM_BASE:
        # SPEAKING (responding): the test fixture replays a token stream slowly,
        # because this backend delivers replies in one piece (see M3).
        page.goto(f"{BASE}/")
        page.wait_for_selector(".jv-core", timeout=30_000)
        page.wait_for_timeout(1500)
        page.route(
            "**/v1/chat/completions",
            lambda route: route.continue_(url=f"{STREAM_BASE}/v1/chat/completions"),
        )
        box = page.locator("textarea").first
        box.fill("Describe the city of Paris in three sentences.")
        box.press("Enter")
        wait_state(page, "speaking", 60)
        page.wait_for_timeout(2500)
        shot(page, "05-speaking-responding")
        page.evaluate("window.__rafCalls = 0")
        page.wait_for_timeout(1000)
        print(
            "responding: animation frames in 1 s =", page.evaluate("window.__rafCalls")
        )
        page.wait_for_selector('.jv-core[data-state="idle"]', timeout=120_000)
        page.unroute("**/v1/chat/completions")
        print("states (replayed stream):", page.evaluate("window.__states")[-4:])

    print("page errors:", errors[:10])
    browser.close()
