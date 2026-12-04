# AURIX — Milestone 1: audit, architecture and redesign plan

Date: 2026-12-04. Repository: github.com/DiegoSxnpai/aurix (`main`).

## 0. Why the previous attempt failed

The J.A.R.V.I.S. interface kept OpenJarvis's skeleton: a conversation list and navigation list
on the left, a chat column with the input at the bottom, upstream's pages behind the
navigation. It added a palette, an SVG ring and two side panels. Voice was still upstream's
"click to record, click to stop, text appears in the box". That is a reskin. AURIX replaces the
shell, the screens, the visual system and the interaction model, and makes voice the primary
way to use it.

## 1. Audit: what exists and what happens to it

| Area | What exists today | Verdict |
|---|---|---|
| Server | FastAPI, OpenAI-compatible `/v1/chat/completions`, health, models, approvals, audit log | **Keep** |
| Model providers | Engines: Ollama, cloud (Anthropic, OpenAI, Google), LiteLLM, NVIDIA NIM, OpenAI-compatible servers, llama.cpp, Apple FM | **Keep**; Claude stays default |
| Agent loop | Orchestrator with tools (think, calculator, web search, memory, …), approval gate, per-request tool events (added in our M2) | **Keep, extend**: it returns the answer in one piece when tools are on. Voice needs token streaming and cancellation, so the loop gets a streaming mode |
| Memory | SQLite + full-text search; API can store, search, report stats | **Extend**: list, edit, delete, source and date per item (needed for the Memory section) |
| Conversations | Stored only in the browser (`localStorage`), per device and per address | **Replace**: server-side store (SQLite) with search, so voice, text, the desktop app and other devices share one history. Existing browser conversations are imported once |
| Speech to text | Batch only: upload a finished recording to `/v1/speech/transcribe`; providers faster-whisper, OpenAI Whisper, Deepgram | **Reuse providers** inside a new real-time voice engine |
| Text to speech | Batch only: whole reply to `/v1/speech/synthesize`; providers Kokoro (no German), OpenAI, ElevenLabs, Cartesia | **Reuse providers**; add Chatterbox Multilingual (German + English, GPU) and Piper (German + English, CPU) with streaming |
| Voice interaction | None: no voice activity detection, no streaming, no interruption, no wake word, no continuous mode | **Build new** (Milestone 3) |
| Frontend | React 19, Vite, Tailwind 4, zustand, motion, react-markdown with code highlighting and maths, recharts; ~25,000 lines; upstream pages plus our HUD | **Keep the toolchain and the API/data layer. Replace the app shell, navigation, design system and every screen.** Upstream pages stay reachable only until their AURIX section replaces them (no empty placeholder sections) |
| Desktop shell | Tauri 2 + WebView2; tray, global shortcuts, autostart, notifications, single instance; Ollama sidecar; first launch clones the backend and runs `uv sync` | **Keep, extend**: microphone permission, no background throttling while a conversation runs, global push-to-talk key, first-run model download screen |
| System telemetry | Live CPU/GPU/memory/disk/network stream (our M2) | **Keep** (System section) |
| Build pipeline | Our workflow: frontend tests, backend suite on Linux and Windows, NSIS installer | **Keep**, rename |
| Analytics | Upstream's opt-in PostHog analytics and "win a Mac mini" leaderboard prompt | **Remove** (proposed): a private local-first assistant should not ship analytics |

## 2. Target architecture

```
Desktop shell (Tauri 2, WebView2)
└── AURIX UI (React)
    ├── presentation      shell, sections, AURIX Core renderer (WebGL2), components
    ├── assistant state   pure state machine: idle, listening, thinking, speaking, executing, error
    ├── conversation      turns, streaming, interruption, persistence (server API)
    ├── voice engine      AudioWorklet capture and playback, devices, modes, barge-in
    └── api client
            │  localhost: HTTP, server-sent events, WebSocket
Backend (Python, FastAPI)
    ├── /v1/voice/listen   WebSocket in: 16 kHz audio. Out: speech start/end, partial and final
    │                      transcripts, wake word. Silero VAD, faster-whisper, openWakeWord
    ├── /v1/voice/speak    streaming speech per sentence. Chatterbox, Piper, Kokoro, cloud voices
    ├── /v1/conversations  create, list, search, rename, delete, messages
    ├── /v1/chat/...       streaming agent loop with cancellation and tool events
    ├── memory, agents, tools, approvals, audit (existing, extended)
    └── /v1/aurix/system   live telemetry (existing)
Voice worker (separate Python environment, supervised by the backend)
    └── GPU models: Whisper large-v3-turbo, Chatterbox Multilingual (RTX 4060)
```

Presentation never owns behaviour: the core visualization, the captions and the controls read
the same state the voice and conversation engines produce, and tests drive those engines
without a screen.

**Why a separate voice worker.** Chatterbox pins `torch==2.6.0`, `transformers==5.2.0`,
`diffusers==0.29.0` and `numpy<2` (on Python < 3.13). Installing that into the backend's
environment would fight its own dependencies. The worker has its own environment and talks
to the backend over localhost; if it is missing or still downloading, AURIX falls back to Piper
and says so in Settings.

### 2.1 Conversation turn, spoken

1. **Capture.** `getUserMedia` with echo cancellation, noise suppression and gain control.
   An AudioWorklet resamples to 16 kHz mono and sends 20 ms frames over the WebSocket.
2. **Hear.** Silero VAD marks speech start and end. While you speak, Whisper re-decodes the
   current utterance about every 400 ms (partial captions). At the end of speech
   (≥ 600 ms of silence, adjustable) it produces the final text. Language: German or
   English detected per utterance, or fixed in Settings.
3. **Think.** The final text becomes a user message in the *current* conversation, the same
   one the text box writes to. The streaming agent loop answers; tool calls appear as
   EXECUTING with the tool's name.
4. **Speak.** Streamed text is cut at sentence and clause boundaries and turned into spoken
   form (no markdown or code read aloud; code is summarised). Each piece goes to text to
   speech as soon as it is complete, so AURIX starts talking while the rest is generated.
5. **Interrupt.** If you start speaking while AURIX talks (≥ 250 ms of speech above the
   echo floor), playback stops within one audio frame, the model and speech generation are
   cancelled, and the reply is saved only up to what you actually heard, marked
   "interrupted". Your new utterance starts the next turn. The stop button and Esc do the same.

**Modes.** Push-to-talk (hold a key or button; also a global hotkey), continuous conversation
(microphone open, turns detected automatically), and wake word "Aurix" (openWakeWord with a
custom-trained model) that opens a continuous conversation until it goes quiet. Muting stops
the microphone track itself, not just the display.

**Latency targets** (end of your speech → first audio, Claude as the model, RTX 4060):

| Step | Piper voice | Chatterbox voice |
|---|---|---|
| End-of-speech detection | 0.6 s | 0.6 s |
| Final transcript (Whisper turbo, GPU) | 0.2 s | 0.2 s |
| First sentence from Claude | 0.6–1.2 s | 0.6–1.2 s |
| First audio | ≤ 0.1 s | 0.4–0.9 s |
| **Total** | **≈ 1.5–2 s** | **≈ 2–3 s** |

Sub-second replies, as in speech-to-speech products, need a speech-to-speech model; that is not
possible with Claude through a text pipeline, so these targets are the honest goal.

## 3. Interface redesign

### 3.1 Identity

| Token | Value | Use |
|---|---|---|
| Graphite 0 | `#07090C` | window background |
| Graphite 1 | `#0E1217` | raised layers |
| Graphite 2 | `#151A21` | controls, inputs |
| Line | `rgba(170,195,225,.08)` | the few separators that stay |
| Aurix cyan | `#3EE6D9` | primary accent, AURIX's own light |
| Violet | `#8E7BFF` | secondary: thinking, memory, agents |
| Text | `#EEF3F8` / `#A4AFBD` / `#6B7686` | primary / secondary / tertiary |
| Fault | `#FF6E7F` | error, used sparingly |

- **Type.** One family with real weights instead of a "sci-fi" display face: Sora
  (geometric, open) for the wordmark, headings and UI, with tabular figures for numbers.
  No tracked-out capitals as decoration.
- **Depth without live blur.** Glass is built from translucent graphite layers, a fine inner
  light edge and the core's light falling on the surfaces (rendered by the core itself),
  not `backdrop-filter`. Live blur over an animating scene would re-blur every frame (in M2
  we measured blur alone costing up to 65 % of a core).
- **Motion principle.** Motion reports state. The core always shows what AURIX is doing;
  everything else moves only when it changes (panels slide in from where they belong,
  messages settle, controls answer the press). One consistent spring curve, 60 fps.

### 3.2 The AURIX Core

A WebGL2 component, not an image or a looping video:

| Layer | What it is |
|---|---|
| Particle field | 3,000–6,000 GPU particles on a flowing spherical shell (curl noise) |
| Light core | a luminous centre with bloom; its brightness and colour carry the state |
| Structure | two to four thin orbiting arcs; their speed and spacing show activity |
| Wave ring | the live spectrum of your voice (listening) or AURIX's voice (speaking) |

| State | Driven by | Behaviour |
|---|---|---|
| Idle | nothing in progress | slow breathing, drifting particles; capped at 30 fps |
| Listening | microphone analyser | the shell swells with your volume; the wave ring follows your voice |
| Thinking | request sent, no output yet | arcs accelerate and interleave, violet light, particles swirl inward |
| Speaking | AURIX's audio output analyser | the core pulses with the speech envelope; the wave ring shows its voice |
| Executing | tool-call events | one arc segment per running tool, with the tool named beside the core |
| Error | failed request, microphone or voice | a short coral flare, particles scatter and settle; the message says what failed |

All inputs are real signals. Hidden or minimised window: rendering stops. Reduced motion:
the core holds still and shows state by light and the label only. No WebGL: a Canvas2D
fallback with the same states.

### 3.3 Layout

Navigation lives in the window's own title bar: the AURIX mark, the sections as words, and on
the right the model, microphone state and approvals. No sidebar.

```
┌─ ◎ AURIX   Home  Conversations  Memory  Agents  Tools  System  Activity      Claude ▾  ◉ mic  ⚙ ─┐
│                                                                                                │
│   You                                     ·  ·    ·                         Now                 │
│   "Wie wird das Wetter morgen?"         ·   ╭───────╮   ·                  ● web_search 1.2 s   │
│                                       ·    ( (  ◉  ) )    ·                ○ answer             │
│                                         ·   ╰───────╯   ·                                      │
│   AURIX                                    ·  ·    ·                       Recalled             │
│   "Morgen wird es bewölkt,              Thinking — web search              "Home city: …"      │
│    um die 6 Grad …"                                                                             │
│                                                                                                │
│        ◉ mute    ■ stop speaking    ⟲ conversation on        Type instead …            ⏎       │
└────────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **Home** is AURIX itself: the core at the centre, the live exchange (your words as you say
  them, AURIX's words as it speaks them) on the left, what it is doing and what it recalled on
  the right, and one control dock: mute, stop speaking, conversation mode, text input.
  "Immersive" hides everything but the core and captions.
- **Conversations**: all threads, full-text search, markdown and code, attachments, copy,
  regenerate, edit. The core shrinks to a small live presence in the header, so state stays
  visible while reading. Voice can continue here; it writes into the open thread.
- **Memory**: everything AURIX remembers, where it came from and when; edit, forget, search.
- **Agents**: specialised agents and running tasks with progress, history, cancel.
- **Tools**: connected tools and integrations, their permissions and approval rules.
- **System**: live hardware (CPU, GPU, memory, disk, network), models loaded, voice worker.
- **Activity**: what AURIX did: requests, tool runs, approvals, errors, with timings.
- **Settings**: models and providers, voice (microphone, speaker, voice, speed, language,
  mode, wake word, end-of-speech delay), personality, appearance, permissions.

Window sizes: designed at 1440×900, works down to the 960×640 minimum (the right column folds
under the captions; the dock stays).

## 4. Personality

A persona prompt for AURIX: calm, precise, conversational, confident about what it knows and
plain about what it doesn't, a little dry wit when the moment allows, short when short is
enough. Spoken replies follow speech rules: short sentences, no lists read as symbols, numbers
and units said naturally. Settings: language (auto, German, English), address in German
(du / Sie), length (brief / normal / detailed), wit (off / light).

## 5. What is removed or renamed

- The J.A.R.V.I.S. HUD (core, panels, palette, fonts) and every J.A.R.V.I.S./Jarvis name in
  the UI, desktop app (name, identifier, installer, tray), docs, workflow, API paths
  (`/v1/jarvis` → `/v1/aurix`) and the first-launch folder (`~/AURIX`). The Python package
  keeps its internal name `openjarvis` for now; renaming it would touch every import and
  is not user-visible.
- Upstream's sidebar, layout and pages, each as soon as its AURIX section replaces it.
- Upstream analytics and the leaderboard prompt (proposed, see decisions).

## 6. Milestones and how each is proven

| # | Deliverables | Proof |
|---|---|---|
| 2 | AURIX identity and renames; new shell and title-bar navigation; AURIX Core (WebGL2, six states from real signals, fallbacks); Home and Conversations (text, streaming, history, search) and System built new; remaining sections hosted in the new shell until M4 | Vitest (state machine, renderer parameters), Playwright screenshots of every state, frame rate and CPU measured in idle/listening/speaking, Windows installer from CI |
| 3 | Voice worker; streaming listen and speak endpoints; streaming agent loop with cancellation; server-side conversations (with import); voice engine with push-to-talk, continuous mode, barge-in, stop, mute, device choice; voice settings | pytest with recorded German and English audio; end-to-end browser test with a real recorded voice fed as the microphone and AURIX's audio output captured (answer spoken, interruption works); latency measured; **your test on the PC with microphone, speakers and GPU voices** |
| 4 | Memory, Agents, Tools, Activity and Settings sections built new; attachments, regenerate, edit; personality settings; wake word "Aurix" | pytest, Playwright, persona conversation tests |
| 5 | Full QA as listed in the brief: all tests, real voice in both languages, interruptions, Windows functions, performance and memory, installer | QA report with measurements |

## 7. Risks

| Risk | Mitigation |
|---|---|
| Echo: with speakers instead of a headset, AURIX may hear itself and "interrupt" itself | Chromium cancels echo of audio the browser itself plays; verify in WebView2 first thing in M3. Fallback: route playback through a WebRTC loopback so it becomes the echo reference; headset as last resort |
| First run downloads 4–6 GB (CUDA PyTorch, Whisper, Chatterbox) | First-run screen with real progress and resume; Piper works immediately meanwhile |
| 8 GB VRAM: Whisper (~1.5 GB) and Chatterbox (~3–4 GB) fit; a large local LLM on the same GPU does not | Claude as default model; Settings shows VRAM use and warns |
| Fresh repository history | Upstream fixes are ported by hand when useful |
| The Pi has no GPU, microphone or speakers | On the Pi: text, Piper voice and recorded-audio tests. Real voice is proven on your PC |
| Browsers on other devices block the microphone over plain http | The desktop app is the voice client; the Pi stays text-first unless HTTPS is set up |

## 8. Decisions needed from you

1. **Where M3 is built and tested.** Real microphone, speakers, GPU voices and echo can only be
   proven on your Windows PC. Recommended: run Claude Code on the PC for Milestone 3 (the
   Code tab works there), so builds and voice tests run on the real hardware. The
   alternative: I keep building on the Pi with recorded audio, and you test each installer.
2. **Remove upstream analytics and the leaderboard prompt?** Recommended: yes.
3. **Voices.** The default voices are the ones that ship with Chatterbox and Piper. A custom
   voice can be cloned from a short recording, but only of a voice you have the right to use
   (your own or a licensed sample).
