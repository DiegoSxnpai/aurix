# J.A.R.V.I.S. — Milestone 1: Repository Audit

Audit of `open-jarvis/openjarvis` (commit `aa0faf8`, Dec 2026) against the J.A.R.V.I.S.
specification. Goal: reuse everything that works, and find what is missing or risky.

## 1. What OpenJarvis is today

| Layer | Where | Size | Notes |
|---|---|---|---|
| Python backend (FastAPI) | `src/openjarvis/` | ~181k lines, 677 test files | Agents, tools, memory, engines, security, speech, scheduler, channels |
| Web UI (React 19 + Tailwind 4 + zustand) | `frontend/src/` | ~27k lines, 27 test files | Chat, dashboard, agents, data sources, logs, settings |
| Desktop shell (Tauri 2, Rust) | `frontend/src-tauri/` | `lib.rs` ~4.5k lines | Boots a local backend + Ollama, tray, overlay, keyring |
| Rust core extension | `rust/` | ~28k lines | Performance-critical pieces (`openjarvis_rust`) |
| CI | `.github/workflows/` | 13 workflows | Includes Windows x64/ARM64 NSIS installer builds (`desktop.yml`) |

Runtime shape: `jarvis serve` exposes an OpenAI-compatible API (`/v1/chat/completions`, SSE
streaming) plus ~150 management routes. The web UI is served by the same process. The desktop
app either starts that backend locally (`uv sync` + `jarvis serve`) or points at a remote one.

## 2. Reusable components (keep, build on)

| Area | Existing component | Reuse for |
|---|---|---|
| Model providers | `engine/` — Ollama, LM Studio, vLLM, llama.cpp, SGLang, MLX, Lemonade, Exo, NIM, LiteLLM; `engine/cloud.py` — OpenAI, Anthropic, Gemini, OpenRouter, DeepSeek, MiniMax | Section 6 (all required providers already exist) |
| Model routing | `MultiEngine`, `server/cloud_router.py`, complexity tiers, `IntelligenceConfig.model_chat/model_short` | Per-task model selection |
| Agents | `agents/orchestrator.py` (tool loop), `native_react`, `operative`/`monitor_operative` (long-running), managed agents with tasks/pause/resume/recover/traces (`server/agent_manager_routes.py`) | Sections 6 + 9 |
| Tools | 60+ registered tools: `shell_exec`, `file_read/write`, `apply_patch`, browser automation (Playwright), `code_interpreter`(+docker), `http_request`, git, calendar, weather, `web_search`, knowledge graph, memory, `agent_spawn/kill`, approval queue tools | Sections 8 + 9 |
| Memory | `memory/` SQLite FTS (+ FAISS/ColBERT options), `memory_service` facts, auto context injection, `memory_manage` tool | Section 7 |
| Security | `security/`: capability policy, injection scanner, guardrails engine, audit log (`audit.db`), file policy, subprocess sandbox, taint tracking, SSRF guard, credential stripper, rate limiter; approval queue `/v1/approvals/*` | Section 12 |
| Speech | STT: faster-whisper (VAD filter), OpenAI Whisper, Deepgram. TTS: Kokoro (local, British voices), ElevenLabs, OpenAI, Cartesia. `/v1/speech/transcribe` | Section 4 |
| Desktop | Tauri plugins already wired: tray, notification, global-shortcut, autostart, single-instance, updater, dialog, shell; OS keyring for API keys (Windows Credential Manager); quick-ask overlay window | Section 10 |
| Briefing / proactive | `morning_digest` agent (with TTS), scheduler, connectors (Gmail/Calendar/Drive via OAuth), weather tool | Section 11 |
| Personality | `assistant_name="Jarvis"`, persona directories, `system_prompt_path`, identity prompt injection | Section 11 |
| Telemetry | Traces, per-request model/latency/tokens (`XRayFooter`), energy/GPU via NVML | "Which model is processing", dashboard |
| UI building blocks | `motion` animations, react-markdown + rehype-highlight + KaTeX, sonner toasts, command palette, SSE event stream (`agent_turn_start`, `inference_start`, `tool_call_start`, …) | Sections 3 + 5 |

## 3. Gap analysis against the specification

Legend: ✅ exists · 🟡 partial · ❌ missing

### 3.1 Interface (spec §3)
| Requirement | Status | Notes |
|---|---|---|
| Full-screen HUD, central animated visualization, rings, particles, waveforms | ❌ | Current UI is a conventional chat/dashboard layout |
| State-driven visualization (idle/listening/thinking/speaking/executing/error) | ❌ | SSE events already carry the signals needed to drive states |
| Real system data in panels | 🟡 | Telemetry/energy exist; CPU/RAM/disk/network/process data not exposed |
| Frameless window | ❌ | `decorations: true` in `tauri.conf.json` |

### 3.2 Voice (spec §4)
| Requirement | Status | Notes |
|---|---|---|
| STT, push-to-talk | ✅ | `MicButton` → `/v1/speech/transcribe` (batch) |
| German + English | ✅ | Whisper is multilingual; language currently auto/implicit |
| Wake word "Jarvis" | ❌ | Nothing in repo. openWakeWord ships a pre-trained "hey jarvis" model |
| Continuous listening / VAD / auto speech start | ❌ | Only Whisper's internal VAD filter on finished recordings |
| Microphone selection | ❌ | Uses default device |
| Natural TTS, British voice, speed | 🟡 | Backends exist (Kokoro `bm_*`/`bf_*`, ElevenLabs, OpenAI); only per-message "speak" button |
| Low-latency streaming TTS | ❌ | Whole-message synthesis |
| Interrupt while speaking (barge-in) | ❌ | |
| Speak while showing text | ❌ | |

### 3.3 Text chat (spec §5)
| Requirement | Status | Notes |
|---|---|---|
| Streaming, markdown, code highlighting, copy | ✅ | |
| Multiple conversations, search | 🟡 | Exist, but stored only in **browser localStorage** — per device, lost with browser data |
| Regenerate, edit previous message | ❌ | |
| File / image attachments | ❌ | Backend has `pdf_extract`, `file_read`, vision-capable cloud models |
| Voice and text share one conversation | ❌ | Requires server-side conversations |

### 3.4 Intelligence (spec §6)
| Requirement | Status | Notes |
|---|---|---|
| All required providers | ✅ | See §2 |
| Configure keys | 🟡 | Desktop app: keyring. Browser: not possible (by design) |
| Switch model without restart | ✅ | Per-conversation model picker |
| Different models per task | 🟡 | `model_chat`/`model_short` config only, no UI |
| Show active model | ✅ | `XRayFooter` |
| Planning, tool selection, execution, recovery | 🟡 | Orchestrator tool loop + managed agents; no user-facing plan display |
| Hide chain-of-thought | 🟡 | `think` tool output must stay internal; plans should be a separate, concise event |

### 3.5 Memory (spec §7)
| Requirement | Status | Notes |
|---|---|---|
| Persistent long-term memory, retrieval, auto-injection | ✅ | Verified on the Pi deployment |
| Preferences / project context / decisions | 🟡 | `user_profile_manage`, `record_decision` tools exist; not surfaced |
| Summarization, expiration, cleanup | 🟡 | `sessions/compression.py`; no expiry policy |
| Inspect / edit / delete UI | ❌ | API has only store/search/stats/config/index — no list/update/delete |

### 3.6 Computer integration (spec §8, Windows-first)
| Requirement | Status | Notes |
|---|---|---|
| CPU/RAM/disk/network/processes/uptime | ❌ | `psutil` is already a dependency; no tool/API |
| GPU usage, temperatures | 🟡 | NVIDIA via NVML only; Windows temps need LibreHardwareMonitor/WMI |
| Launch/close/find apps, switch windows | ❌ | No Windows code at all |
| File search / organize / documents | 🟡 | `file_read/write`, `pdf_extract`; no search/move/organize with approval |
| PowerShell with allowlist | 🟡 | `shell_exec` exists (POSIX-oriented); no PowerShell policy |

### 3.7 Autonomous agents (spec §9)
| Requirement | Status | Notes |
|---|---|---|
| Multi-step tasks, monitoring, history, cancellation | 🟡 | Managed agents + traces + pause/delete; chat-initiated tasks are not tracked as tasks |
| Approval before destructive steps | ❌ in server | Tools with `requires_confirmation` are **always refused** when run by the server (no callback). Approval queue exists but is not wired into the chat flow |
| Parallel execution | 🟡 | `agent_spawn` / hybrid agents |

### 3.8 Desktop (spec §10)
| Requirement | Status | Notes |
|---|---|---|
| Native app, Windows installer | ✅ | Tauri 2 + NSIS in CI |
| Tray, global shortcut, autostart, single instance | ✅ | Shortcut: Win+Shift+Space → overlay |
| Frameless window, configurable behavior | ❌ | |
| Background voice operation | ❌ | Needs wake-word service running while minimized |

### 3.9 Additional (spec §11)
| Requirement | Status | Notes |
|---|---|---|
| System dashboard | 🟡 | Energy/telemetry only |
| Daily briefing | ✅/🟡 | `morning_digest` agent + TTS; needs system status + voice trigger |
| Notifications | 🟡 | Tauri notification plugin present; no event→notification wiring for tasks |
| Personality settings | 🟡 | Config exists; no UI for voice, formality, response length, wake word |

## 4. Technical risks

### Architecture / process
1. **Windows code cannot be built or run on the current dev machine** (Raspberry Pi, ARM Linux).
   Backend logic and the web UI can be developed and tested here; Windows integration, WebView2
   audio, tray/frameless behavior and the installer need Windows CI runners or the user's PC.
2. **Upstream moves fast** (frequent releases). A large fork drifts. Mitigation: put J.A.R.V.I.S.
   code in new modules (`src/openjarvis/jarvis_os/`, `frontend/src/jarvis/`), keep edits to
   core files small, rebase per milestone.
3. **Topology**: OS control must run on the Windows PC; the always-on server is the Pi. Where
   the "brain" and memory live is an open decision (see architecture doc).

### Security
4. **LLM + OS control = prompt-injection target.** Web pages, emails and files can carry
   instructions. Mitigations available: taint tracking, injection scanner, capability policy.
   Missing: a mandatory approval gate in the chat/voice path for every write/exec action.
5. **Network exposure.** The Pi deployment currently lets any LAN device use the API without a
   key. That is acceptable for chat, **not** for anything that can control a PC. OS-control
   endpoints must bind to `127.0.0.1` on the PC or require strong auth.
6. **PowerShell**: needs an allowlist + argument validation + read/write classification;
   no free-form `Invoke-Expression`, no elevation.

### Performance
7. **HUD animation cost** inside WebView2: continuous canvas/WebGL can burn CPU/GPU while idle.
   Must throttle when hidden/minimized, honor reduced-motion, and drive motion from real events.
8. **Voice latency**: batch STT after end-of-speech + whole-message TTS gives multi-second
   delays. Needs VAD endpointing, sentence-streamed TTS, and early playback.
9. **Local models on the Pi are slow** (~5 tokens/s, 30–60 s replies). Voice requires a fast
   model (Claude Haiku/Sonnet or a local model on the PC's GPU).
10. **Background wake word** must be cheap (<2% CPU). openWakeWord on CPU meets that.

### Data / scalability
11. Conversations in browser storage are fragile and per-device → must move server-side.
12. SQLite is fine for a single user; keep everything single-user by design.

## 5. Design note on visuals
The HUD is an original design in the spirit of the films' holographic aesthetic (dark, cyan,
rings, glass panels). No Marvel artwork, logos, sounds or film assets are used. "J.A.R.V.I.S."
is the app's name for personal use.
