"""Drive the AURIX desktop UI through every screen and the six Core states.

Usage:
    python scripts/aurix/walkthrough.py BASE_URL OUT_DIR [REPLAY_URL]

BASE_URL    a running `jarvis serve` with the built frontend, the
            orchestrator agent, a speech-to-text backend (faster-whisper) and
            the `claude-haiku-5-5` model (it calls tools reliably).
OUT_DIR     where the PNG screenshots and `results.json` go (the copies in
            docs/aurix/screenshots are converted to WebP to keep the repository small).
REPLAY_URL  optional: `replay_sse.py`, a test fixture that replays a token
            stream slowly, for a second Responding capture.

Every state is reached through the real app: the microphone is Chromium's fake
capture device (a tone), replies come from the model, the error is a refused
network request. Headless Chromium renders WebGL in software (SwiftShader), so
the frame rates printed here are a floor, far below a GPU-backed WebView2.

Set CHROMIUM to a browser executable to use instead of Playwright's own.
"""

import json
import os
import sys

from playwright.sync_api import sync_playwright

BASE = sys.argv[1].rstrip("/")
OUT = sys.argv[2]
STREAM_BASE = sys.argv[3] if len(sys.argv) > 3 else None
CHROMIUM = os.environ.get("CHROMIUM") or None
MODEL = os.environ.get("AURIX_MODEL", "claude-haiku-5-5")

SETTINGS = {"speechEnabled": True, "defaultModel": MODEL}

TRACK = """
window.__states = [];
window.__raf = 0;
const _raf = window.requestAnimationFrame.bind(window);
window.requestAnimationFrame = (cb) => { window.__raf++; return _raf(cb); };
new MutationObserver(() => {
  const el = document.querySelector('.ax-home');
  const st = el && el.getAttribute('data-state');
  const last = window.__states[window.__states.length - 1];
  if (st && (!last || last[1] !== st)) window.__states.push([Math.round(performance.now()), st]);
}).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-state'], childList: true });
"""

results: dict = {"states": {}, "screens": [], "notes": []}


def core_stats(page):
    return page.evaluate("window.__aurixCore ? {...window.__aurixCore} : null")


def state(page):
    return page.locator(".ax-home").first.get_attribute("data-state")


def label(page):
    return page.locator(".ax-home__state").first.inner_text()


def shot(page, name, full=False):
    page.screenshot(path=f"{OUT}/{name}.png", full_page=full)
    print(f"{name}.png")


def capture_state(page, name, key, settle_ms=1500):
    # Short-lived states (thinking, executing) are captured at once.
    page.wait_for_timeout(settle_ms)
    stats = core_stats(page)
    shot(page, name)
    results["states"][key] = {
        "label": label(page),
        "data_state": state(page),
        "core": stats,
    }
    print(f"  state={state(page)!r} label={label(page)!r} core={stats}")


def wait_state(page, wanted, timeout_s):
    page.wait_for_selector(f'.ax-home[data-state="{wanted}"]', timeout=timeout_s * 1000)


def nav(page, path):
    """Navigate inside the app (keeps the session log), like a nav-bar click."""
    page.evaluate(
        "(p) => { history.pushState({}, '', p); dispatchEvent(new PopStateEvent('popstate')); }",
        path,
    )


def raf_per_second(page, seconds=3):
    page.evaluate("window.__raf = 0")
    page.wait_for_timeout(seconds * 1000)
    return round(page.evaluate("window.__raf") / seconds, 1)


def composer(page):
    return page.get_by_label("Message AURIX", exact=True).first


def send(page, text):
    box = composer(page)
    box.fill(text)
    box.press("Enter")


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=CHROMIUM,
        headless=True,
        args=[
            "--no-sandbox",
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--ignore-gpu-blocklist",
        ],
    )
    ctx = browser.new_context(
        viewport={"width": 1440, "height": 900}, permissions=["microphone"]
    )
    ctx.add_init_script(
        "if (!localStorage.getItem('openjarvis-settings')) "
        f"localStorage.setItem('openjarvis-settings', JSON.stringify({json.dumps(SETTINGS)}));"
    )
    ctx.add_init_script(TRACK)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)

    # ── IDLE ────────────────────────────────────────────────────────────
    page.goto(f"{BASE}/")
    page.wait_for_selector(".ax-home .ax-core canvas", timeout=30_000)
    page.wait_for_timeout(5000)
    capture_state(page, "01-home-idle", "idle")
    results["idle_raf_per_s"] = raf_per_second(page, 10)
    print("  idle animation frames per second:", results["idle_raf_per_s"])

    # ── LISTENING (real microphone: Chromium's fake capture device) ───
    page.locator(".ax-home .ax-composer__mic").click()
    wait_state(page, "listening", 10)
    capture_state(page, "02-listening", "listening")
    results["states"]["listening"]["raf_per_s"] = raf_per_second(page, 2)
    page.locator(".ax-home .ax-composer__mic").click()
    try:
        wait_state(page, "thinking", 8)
        capture_state(page, "03-thinking-transcribing", "thinking_transcribing", 0)
    except Exception as exc:  # transcription may finish before we look
        results["notes"].append(f"transcribing not caught: {exc}")
    # A tone transcribes to nothing or to a short phrase; if a phrase came
    # out, Home sent it. Either way wait for quiet.
    page.wait_for_selector('.ax-home[data-state="idle"]', timeout=240_000)
    results["transcribed_turns"] = page.evaluate(
        "JSON.parse(localStorage.getItem('openjarvis-conversations') || '{}')"
    )

    # ── THINKING → RESPONDING (real model) ──────────────────────────────
    send(page, "In two short sentences: why do people enjoy sunrise walks?")
    wait_state(page, "thinking", 20)
    capture_state(page, "04-thinking", "thinking", 300)
    try:
        wait_state(page, "speaking", 120)
        capture_state(page, "05-responding", "speaking_responding")
        results["states"]["speaking_responding"]["raf_per_s"] = raf_per_second(page, 1)
    except Exception as exc:
        results["notes"].append(
            f"responding not caught (reply arrived in one piece?): {exc}"
        )
    page.wait_for_selector('.ax-home[data-state="idle"]', timeout=300_000)
    page.wait_for_timeout(1500)
    shot(page, "06-home-after-reply")

    # ── EXECUTING (the agent calls a tool) ──────────────────────────────
    send(
        page,
        "Use the web_search tool to find the current population of Tokyo, then answer in one sentence.",
    )
    try:
        wait_state(page, "executing", 120)
        capture_state(page, "07-executing", "executing", 0)
    except Exception as exc:
        results["notes"].append(f"executing not reached: {exc}")
    page.wait_for_selector('.ax-home[data-state="idle"]', timeout=300_000)
    page.wait_for_timeout(1500)
    shot(page, "08-home-after-tool")

    # ── ERROR (the chat request is refused on the network) ─────────────
    page.route("**/v1/chat/completions", lambda route: route.abort("connectionrefused"))
    send(page, "This request will fail on purpose.")
    wait_state(page, "error", 20)
    capture_state(page, "09-error", "error")
    page.unroute("**/v1/chat/completions")
    page.wait_for_selector('.ax-home[data-state="idle"]', timeout=20_000)
    results["state_sequence"] = page.evaluate("window.__states")

    # ── Every section ───────────────────────────────────────────────────
    screens = [
        ("10-conversations", "/conversations", None),
        ("12-memory", "/memory", None),
        ("13-agents", "/agents", None),
        ("14-tools", "/tools", None),
        ("16-system", "/system", 5000),
        ("17-activity", "/activity", None),
        ("19-settings", "/settings", None),
        ("20-settings-voice", "/settings#voice", None),
        ("21-hosted-connect-source", "/tools/sources", None),
        ("22-hosted-agent-workshop", "/agents/advanced", None),
    ]
    for name, path, extra_wait in screens:
        nav(page, path)
        page.wait_for_timeout(extra_wait or 2500)
        raf = raf_per_second(page, 2)
        shot(page, name)
        results["screens"].append({"name": name, "path": path, "raf_per_s": raf})
        print(f"  {path}: animation frames per second = {raf}")
        if name == "10-conversations":
            first = page.locator(".ax-convlist__item button").first
            if first.count():
                first.click()
                page.wait_for_timeout(2000)
                shot(page, "11-conversation-thread")
        if name == "14-tools":
            page.get_by_role("tab", name="Sources").click()
            page.wait_for_timeout(2000)
            shot(page, "15-tools-sources")
        if name == "17-activity":
            page.get_by_role("tab", name="Agent runs").click()
            page.wait_for_timeout(2500)
            shot(page, "18-activity-runs")

    # ── Model menu (Ctrl+K) ─────────────────────────────────────────────
    page.goto(f"{BASE}/")
    page.wait_for_timeout(2500)
    page.keyboard.press("Control+k")
    page.wait_for_timeout(1200)
    shot(page, "23-model-menu")
    page.keyboard.press("Escape")

    # ── Narrow window ───────────────────────────────────────────────────
    page.set_viewport_size({"width": 1000, "height": 760})
    page.wait_for_timeout(1200)
    shot(page, "24-home-narrow")
    page.set_viewport_size({"width": 1440, "height": 900})

    # ── Effects levels and the frame-rate readout ──────────────────────
    for level in ("balanced", "minimal"):
        page.evaluate(
            "(lvl) => { const s = JSON.parse(localStorage.getItem('openjarvis-settings') || '{}');"
            " s.effects = lvl; s.showFrameRate = true;"
            " localStorage.setItem('openjarvis-settings', JSON.stringify(s)); }",
            level,
        )
        page.goto(f"{BASE}/")
        page.wait_for_timeout(4000)
        stats = core_stats(page)
        results.setdefault("effects", {})[level] = stats
        print(f"  effects={level}: {stats}")
        shot(page, f"25-home-effects-{level}")

    # ── Reduced motion: one still frame per state change ───────────────
    page.evaluate(
        "() => { const s = JSON.parse(localStorage.getItem('openjarvis-settings') || '{}');"
        " s.effects = 'full'; s.showFrameRate = false; s.motion = 'system';"
        " localStorage.setItem('openjarvis-settings', JSON.stringify(s)); }"
    )
    page.emulate_media(reduced_motion="reduce")
    page.goto(f"{BASE}/")
    page.wait_for_timeout(3000)
    results["reduced_motion"] = {
        "core": core_stats(page),
        "raf_per_s": raf_per_second(page, 3),
    }
    print("  reduced motion:", results["reduced_motion"])
    page.emulate_media(reduced_motion="no-preference")

    # ── Hidden window: the Core stops ──────────────────────────────────
    page.goto(f"{BASE}/")
    page.wait_for_timeout(2500)
    page.evaluate(
        "() => { Object.defineProperty(document, 'visibilityState', {value: 'hidden', configurable: true});"
        " Object.defineProperty(document, 'hidden', {value: true, configurable: true});"
        " document.dispatchEvent(new Event('visibilitychange')); }"
    )
    page.wait_for_timeout(500)
    results["hidden"] = {"core": core_stats(page), "raf_per_s": raf_per_second(page, 3)}
    print("  hidden window:", results["hidden"])

    if STREAM_BASE:
        page.goto(f"{BASE}/")
        page.wait_for_timeout(2000)
        page.route(
            "**/v1/chat/completions",
            lambda route: route.continue_(url=f"{STREAM_BASE}/v1/chat/completions"),
        )
        send(page, "Describe the city of Paris in three sentences.")
        wait_state(page, "speaking", 60)
        page.wait_for_timeout(2500)
        capture_state(page, "05b-responding-token-stream", "speaking_replayed")
        page.wait_for_selector('.ax-home[data-state="idle"]', timeout=120_000)
        page.unroute("**/v1/chat/completions")

    results["page_errors"] = errors[:20]
    print("page errors:", errors[:10])
    browser.close()

with open(f"{OUT}/results.json", "w") as f:
    json.dump(results, f, indent=2, default=str)
print(
    json.dumps(
        {k: v for k, v in results.items() if k != "transcribed_turns"},
        indent=2,
        default=str,
    )
)
