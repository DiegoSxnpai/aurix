# J.A.R.V.I.S. — Target Architecture and Roadmap

Status: **accepted** (Milestone 1). The decisions below were confirmed by the owner
on 2026-12-03.

## Decisions recorded (2026-12-03)
| Decision | Choice |
|---|---|
| Topology | **Option A** — everything runs on the Windows PC; backend bound to 127.0.0.1. The Pi stays a separate server for phones/browsers. |
| Build & test | **GitHub fork + CI** — `jarvis` branch, one commit per task, Windows installer and Windows tests built by GitHub Actions. |
| Default model | **Claude** (owner's Anthropic key, stored in the Windows Credential Manager). |
| Default voice | **Chatterbox Multilingual** (free, local, de + en, voice from a short sample) on the PC's **RTX 4060 (8 GB)** via CUDA. Automatic fallback: Kokoro (English, British voice) + Piper "Thorsten" (German) on CPU. ElevenLabs/OpenAI remain optional. |

Consequences:
- The PC backend needs a CUDA build of PyTorch for Chatterbox (~2–3 GB download). The desktop
  app's first-run setup must install it as an optional component, with progress and fallback.
- 8 GB of VRAM is shared between Chatterbox and any local Ollama model; with Claude as the
  default chat model this is not a constraint. Local-model mode must check free VRAM.
- Fallback order for TTS: Chatterbox (GPU) → Kokoro/Piper (CPU) → error state in the HUD.
- Development: `jarvis` branch in a separate git worktree, so the Pi's deployment checkout of
  `/opt/openjarvis` stays on upstream `main`.

## 1. Principles
- Build on OpenJarvis: new capabilities live in new modules; core files get small, reviewed edits.
- Every UI element is driven by real backend state. No simulated activity.
- Local-first where it is fast enough; cloud models only where configured.
- Nothing that writes, deletes, installs or changes security settings runs without approval.
- The OS-control surface is never reachable from the network.

## 2. Topology — decided: Option A

### Option A (recommended): J.A.R.V.I.S. runs on the Windows PC
```
Windows PC
┌────────────────────── J.A.R.V.I.S. desktop app (Tauri 2) ──────────────────────┐
│ WebView2 UI (React)                         Rust shell                         │
│  • HUD + state machine                       • frameless window, tray, hotkey  │
│  • chat (server-side conversations)          • autostart, single instance      │
│  • voice client: mic capture (AEC/NS),       • keyring (Credential Manager)    │
│    TTS playback, audio analyser              • notifications                   │
│  • panels: system, tasks, approvals,         • supervises the backend          │
│    memory, models, settings                                                     │
└──────────────────────── 127.0.0.1 only + per-launch token ─────────────────────┘
                     │ HTTP / SSE / WebSocket
Python backend (`jarvis serve`, started by the app)
  • conversations API (reuses sessions store)   • voice service: wake word, VAD, STT, streaming TTS
  • agent runtime + planner + approval broker   • Windows OS bridge tools
  • memory (+ CRUD, expiry, summaries)          • security: capabilities, audit, injection scan
  • engines: Claude/OpenAI/Gemini (cloud) · Ollama/LM Studio on the PC GPU · the Pi as a
    remote OpenAI-compatible endpoint
```
The Pi keeps serving phones/browsers as today. Memory and conversations live on the PC.

Why: OS control, microphone and speakers are on the PC; latency is lowest; the desktop app
already knows how to run its own backend; nothing that can control the PC is network-exposed.

### Option B: brain on the Pi, PC as a controlled node
The PC app connects *outward* to the Pi over an authenticated WebSocket and executes approved
OS tools on request. One shared memory for phone + PC.
Costs: the Pi's LAN proxy must require authentication again (anyone on Wi-Fi could otherwise
command the PC); voice processing still has to run on the PC (the Pi is too slow for STT/TTS);
more moving parts and failure modes (Pi offline ⇒ no assistant).

## 3. Components

### 3.1 HUD interface (`frontend/src/jarvis/`)
- **State machine** (zustand): `idle → listening → thinking → speaking | executing → idle`,
  plus `error`. Inputs are real events only: voice service (wake/VAD/STT), SSE
  `inference_start` / `tool_call_start` / approval events, TTS playback, errors.
- **Core visualization**: layered SVG rings (GPU-composited CSS transforms) + one canvas for
  particles/waveform. Audio reactivity from a WebAudio `AnalyserNode` on the actual mic or TTS
  stream. Frame budget: 60 fps visible, ≤ 20 fps idle, 0 when hidden/minimized;
  `prefers-reduced-motion` respected.
- **Panels**: system (live metrics), tasks/plan progress, approvals, conversation, model in use.
- **Window**: frameless with custom title bar (`data-tauri-drag-region`), full-screen toggle.
- Visual identity: near-black background, cyan/electric-blue accents, amber status, glass
  panels with 1px glowing borders, a technical display typeface. Original artwork only.

### 3.2 Voice pipeline
```
mic ─getUserMedia(AEC, NS, AGC)─▶ AudioWorklet 16 kHz PCM ─WS─▶ backend
  backend: openWakeWord("hey jarvis") → Silero VAD endpointing → faster-whisper (de/en)
           → conversation turn → LLM stream → sentence splitter → TTS (Kokoro / ElevenLabs /
             OpenAI) → audio chunks ─WS─▶ UI player (WebAudio) → speakers + analyser
barge-in: VAD detects speech during playback → UI stops audio, backend cancels LLM + TTS
```
- Capture and playback in the WebView so the browser's echo cancellation can hear its own TTS
  (needed for barge-in); heavy models in Python.
- Modes: wake word, push-to-talk (global hotkey), continuous conversation.
- Settings: microphone device, language (auto/de/en), voice, speed, wake-word sensitivity.
- Risk to verify early on Windows: mic capture while the window is hidden. Fallback: backend
  captures via `sounddevice` while the UI is hidden (wake word only).
- Default voice engine: Chatterbox Multilingual on the GPU (decided); Kokoro + Piper fallback.
  Chatterbox is not yet an OpenJarvis TTS backend: a new `chatterbox_tts.py` registers it,
  following `kokoro_tts.py`. Piper is also new (`piper_tts.py`).

### 3.3 Conversations (server-side)
- New `/v1/conversations` API on top of `sessions/SessionStore`: list, create, rename, delete,
  search, messages, edit-and-branch, regenerate.
- Voice turns and text turns are written to the same conversation.
- One-time import of existing browser (localStorage) conversations.
- Attachments: upload to the backend; text/PDF/DOCX extracted, images passed to vision models.

### 3.4 Intelligence
- Model roles in config + UI: `chat`, `voice` (fast), `agent/planning`, `summarize`, `vision`.
- Model management page: providers, keys (keyring), local endpoints (Ollama, LM Studio, the
  Pi), connectivity test, current role assignments.
- **Planner**: for multi-step requests the agent first emits a short user-facing plan
  (`plan` SSE event: numbered steps), then executes with `step_start/step_done/step_failed`
  events. Internal reasoning (`think` tool) is never streamed to the UI.

### 3.5 Approval broker
- Tools declare risk: `read` · `write` · `exec` · `destructive` · `admin`.
- `read` runs directly; others pause the agent, emit `approval_required` (tool, readable
  summary, exact command/paths, risk) and wait on the existing
  `/v1/approvals/{id}/approve|deny` routes. Timeout ⇒ deny.
- `destructive`/`admin` require a click (not voice). Everything is written to `audit.db`.
- Untrusted content (web, email, file text) is tainted; tainted context cannot auto-approve.

### 3.6 Memory
- CRUD API (`GET/PATCH/DELETE /v1/memory/items`), categories (preference, project, decision,
  fact), source + timestamps, optional expiry, pinned items.
- Nightly summarization/cleanup job via the scheduler.
- Memory page in the UI: search, edit, delete, pin, export.

### 3.7 Windows OS bridge (`src/openjarvis/tools/windows/`)
| Tool | Risk | Implementation |
|---|---|---|
| `system_status` (CPU, RAM, disk, network, uptime, top processes) | read | psutil |
| `gpu_status`, temperatures | read | NVML / WMI; LibreHardwareMonitor if installed |
| `app_find`, `app_launch` | read / exec | Start-menu index (`Get-StartApps`), App Paths; `os.startfile` |
| `window_list`, `window_focus` | read / exec | pywin32 |
| `app_close` (graceful) / `process_kill` | exec / destructive | `WM_CLOSE` / terminate |
| `file_search`, `doc_read`, `doc_summarize` | read | Windows Search index, size limits |
| `file_organize` (plan → approve → move), `folder_create`, `doc_write` | write | moves only; deletes go to Recycle Bin and need approval |
| `powershell_run` | read / exec / admin | allowlisted cmdlets, AST-checked, no elevation, timeout, output cap |
| Extensible integrations: browser, calendar, email, Home Assistant, servers (SSH), dev tools | — | existing tools/connectors + MCP |

### 3.8 Desktop shell (Rust, `frontend/src-tauri/`)
- Rebrand to J.A.R.V.I.S. (separate app identifier so it can coexist with OpenJarvis).
- First launch downloads the backend from the repository and branch baked in at build time
  (`JARVIS_REPO_URL`, `JARVIS_REPO_BRANCH`; CI sets the fork and `jarvis`) into `~/JARVIS`,
  never reusing an unrelated `~/OpenJarvis` checkout. (Done in M2.)
- Frameless main window, tray menu (show, mute mic, push-to-talk, quit), global hotkeys
  (summon, push-to-talk), autostart toggle, minimize-to-tray, persistent window state.
- Backend bound to 127.0.0.1 with a per-launch random token passed to the WebView.

### 3.9 Notifications and briefing
- Event bus → native notifications: task done/failed, approval waiting, reminders,
  system alerts (CPU/disk thresholds).
- Briefing = `morning_digest` + system status + reminders; triggered by schedule or by voice.

### 3.10 Personality
- `personas/jarvis/`: system prompt (calm, articulate, lightly witty, "sir" sparingly,
  honest about uncertainty, short sentences for speech), language behavior (de/en).
- Settings: name, wake word, voice, language, formality, response length.

## 4. Roadmap

Each milestone ends with: tests green, docs updated, a Windows build artifact (from CI), and a
short verification report. The next milestone starts only after the owner signs off.

| # | Milestone | Main deliverables | Verified by |
|---|---|---|---|
| 1 | Audit & architecture | `01-audit.md`, this document, decisions recorded | Owner review |
| 2 | J.A.R.V.I.S. interface | Visual identity, HUD core with all 6 states driven by real events, frameless window, live system panel (psutil), new layout around existing chat | Vitest (state machine), Playwright screenshots of every state, idle-CPU measurement, Windows build |
| 3 | Voice & conversations | Server-side conversations + import, regenerate/edit/attachments, voice WS service, wake word, VAD, STT de/en, streaming TTS, barge-in, mic selection | pytest (pipeline with recorded audio fixtures), latency measurements (wake→listening, end-of-speech→first audio), Windows manual test script |
| 4 | Intelligence | Model roles + management page, planner + plan events, memory CRUD/expiry + memory page, persona | pytest, Playwright, conversation tests per persona |
| 5 | Computer integration | Windows OS bridge tools, PowerShell policy, approval broker wired into chat + voice | pytest on `windows-latest` CI, mocked unit tests, security tests (injection, allowlist bypass attempts) |
| 6 | Autonomous agents | Chat-initiated tasks as tracked tasks, progress/history/cancel UI, recovery, parallel steps, notifications | End-to-end scenarios ("organize Downloads" with approval, "why is my server slow" over SSH) |
| 7 | Finalization | Security audit, performance pass, polish, docs, signed installer (if certificate available) | Audit report, perf report, installer smoke test |

Status: M1 complete. M2 built and verified on the Pi; the Windows installer comes from CI
(`.github/workflows/jarvis.yml`). See [04-milestone-2-report.md](04-milestone-2-report.md).

## 5. Development workflow — decided: GitHub fork + CI
- Development happens in `/opt/jarvis-dev` (a separate checkout; `/opt/openjarvis` stays on
  `main` for the Pi deployment) on a `jarvis` branch, one commit per task.
- Backend and web UI are built and tested on the Pi. Windows-only parts (OS bridge, WebView2
  audio, installer) need Windows: either GitHub Actions on a fork of the repository (builds the
  installer and runs Windows tests on every push), or builds on the owner's PC.
- Upstream updates are merged per milestone; J.A.R.V.I.S. code stays in its own modules to keep
  merges small.
