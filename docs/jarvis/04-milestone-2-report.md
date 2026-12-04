# Milestone 2 — J.A.R.V.I.S. interface: verification report

Date: 2026-12-04. Built and verified on the Raspberry Pi (`/opt/jarvis-dev`, branch `jarvis`).
The Windows installer is built by CI (`.github/workflows/jarvis.yml`) on every push.

## What changed

**Interface** (`frontend/src/jarvis/`, design in [03-visual-identity.md](03-visual-identity.md))
- The home page is the HUD: the core in the centre, the existing chat beneath it, a rail on the
  right with live system readings and this session's activity. Below 1100 px the rail becomes
  a drawer.
- The core has six states, each set only by a real event:

  | State | Label | Caused by |
  |---|---|---|
  | idle | Standing by | nothing in progress |
  | listening | Listening | the microphone is recording; the rings follow the mic level |
  | thinking | Thinking | request sent, no output yet; speech being transcribed; voice being prepared |
  | speaking | Responding / Speaking | tokens arriving (token cursor) / voice playing (voice spectrum) |
  | executing | Executing | a tool call reported by the backend is running (tool name shown) |
  | error | Error / Offline | a failed request, transcription or voice; backend unreachable |

- System panel: CPU (total and per core, with a 2-minute trace), memory, NVIDIA GPU (only when
  present), disk with read/write rates, network rates, battery (only when present). Values turn
  amber under high load.
- Activity panel: the tools in the current reply and the latest log entries. The upstream
  "Energy and cost" panel opens in the rail instead of replacing it.
- Custom title bar for the frameless window: drag region, wordmark, current state, model
  (opens the model palette), approvals bell, minimise / maximise / close.
- Existing pages (settings, agents, logs, data sources) keep working in the new palette. The
  light theme switch was removed (the HUD is dark-only). The sidebar's model badge and collapse
  button moved to the title bar, and the old chat page became the HUD page.

**Backend** (`src/openjarvis/`)
- `GET /v1/jarvis/system` (snapshot) and `GET /v1/jarvis/system/stream?interval=2` (server-sent
  events) read the machine with psutil and NVML.
- The streaming chat path now reports the agent's own `tool_call_start` / `tool_call_end` events
  while it runs. The event bus is shared by every request, so events are scoped to the request
  that started the agent (`core/run_scope.py`); other requests and background agents do not
  leak into the stream.

**Desktop shell** (`frontend/src-tauri/`)
- Named J.A.R.V.I.S. with its own identifier (`com.jarvis.assistant`), so it can sit next to
  an OpenJarvis install. Frameless window, 1440×900, dark background before first paint.
- First launch downloads the backend from this repository's `jarvis` branch into `~/JARVIS`
  (set at build time by CI), never from upstream and never into an existing `~/OpenJarvis`.
- Self-update is switched off: the update feed is upstream's and would replace J.A.R.V.I.S.
  with OpenJarvis. A J.A.R.V.I.S. update channel is part of Milestone 7.

## Verification

| Check | Result |
|---|---|
| Frontend unit tests (vitest) | 204 passed, 32 files; 45 of them new for the HUD (state machine priorities, error hold, selector stability, SSE parser, formatters, rendering) |
| Backend tests, new | 22 passed (sampler rates and counter resets, fake and partial NVML, both routes, stream errors and disconnect, tool events: ordering, parallel tools, no leaks between runs, unsubscribe, agent failure) |
| Backend regression (server, agents, core) | 1649 passed, 9 skipped; 2 failures are pre-existing and need the compiled Rust extension, which CI builds |
| Lint | `ruff check` and `ruff format --check` clean on `src/` and `tests/` |
| Production build | `npm run build` OK |
| Every state, driven by real events | Playwright walkthrough (`scripts/jarvis/hud_walkthrough.py`), see below |
| Idle cost | see below |
| Windows installer | built by CI on push; not yet installed on the PC |

**State walkthrough.** A real browser drove the running app. The microphone was Chromium's fake
capture device; the requests went to the real backend with the orchestrator agent and its tools.
Recorded state sequence: idle → listening → thinking (transcribing) → idle → thinking → speaking
→ idle → thinking → executing (web_search, Claude Haiku) → thinking → speaking → idle; error
reached by a failed network request. The "Responding" screenshot used `replay_sse.py`, a test
fixture that replays a token stream slowly, because the agent path delivers replies in one piece
(see limitations).

**Idle cost** (`scripts/jarvis/idle_cpu.py`, headless Chromium on the Pi 5, software rendering,
live system stream on):

| | |
|---|---|
| Idle HUD | 3.0–3.4 % of one core (blank page: 0.9–1.2 %); main thread 0.6 % |
| Animation frames / running animations while idle | 0 / 0 |
| Listening, responding | canvas runs at ~60 fps / ~30 fps only while the signal exists |
| Hidden window | system stream disconnects; no frames |

The measurement found one real problem, now fixed: `backdrop-filter` blur on the panels and on
the first-run dialog re-blurred the page on every repaint. The first-run dialog with its blinking
cursor cost 65 % of a core; without the blur it costs 4.2 %. The blur was invisible over the
HUD's smooth background, so nothing changes visually. A GPU-backed WebView2 on Windows will cost
less than these software-rendering numbers.

## Known limitations (carried into later milestones)

- **Replies arrive in one piece when tools are enabled.** The agent path returns the whole
  answer at the end, so "Responding" only flashes before idle. True token streaming through the
  agent is part of Milestone 3.
- **Spoken replies ("Speaking" from voice) are not verified.** The Pi has no TTS engine. The
  code taps the real playback element; it is verified with Chatterbox on the PC in Milestone 3.
- **The GPU row is tested with a simulated NVML only.** The Pi has no NVIDIA GPU; the RTX 4060
  should appear on the PC.
- **Windows-only behaviour is unverified until the installer runs on the PC:** window dragging
  and controls, microphone permission in WebView2, first-launch download (needs git; downloads
  the backend and Python packages, several minutes).
- **The installer is unsigned,** so Windows SmartScreen warns on first run (signing: Milestone 7).
- **The Rust shell compiles only in CI;** the Pi has no Rust toolchain.
- The `openjarvis://` deep-link scheme is unchanged.

## Re-running the checks

```bash
cd frontend && npm test && npm run build
uv run pytest tests/server/test_jarvis_routes.py tests/server/test_agent_stream_tool_events.py
python scripts/jarvis/idle_cpu.py http://127.0.0.1:8000
python scripts/jarvis/hud_walkthrough.py http://127.0.0.1:8000 ./shots http://127.0.0.1:8790
```

The last two need Playwright (`pip install playwright psutil`); the walkthrough also needs
`python scripts/jarvis/replay_sse.py 8790` running for the responding step.
