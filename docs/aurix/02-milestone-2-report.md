# AURIX — Milestone 2 report: the AURIX interface

Milestone 2 replaces the whole frontend with the AURIX design from the
[Milestone 1 plan](01-architecture-and-redesign-plan.md): a new shell with
navigation in the title bar, the AURIX Core rendered in WebGL2, and every
section rebuilt. The backend, its providers, tools, approvals and memory are
unchanged in behaviour; two memory endpoints were added for the new Memory
section.

Everything below was checked in the running app: the walkthrough in
[`scripts/aurix/walkthrough.py`](../../scripts/aurix/walkthrough.py) drives
the built frontend against a real backend (Claude Haiku 5.5 through the
orchestrator agent, faster-whisper for speech, Ollama for local models) and
captures the screenshots in [screenshots/m2](screenshots/m2/).

## What was replaced

| Before | After |
|---|---|
| Upstream sidebar layout (`Layout`, `Sidebar`, `ConversationList`) | AURIX shell: frameless window, navigation as words in the title bar, no sidebar |
| The J.A.R.V.I.S. HUD (`jarvis/`: CSS orb, HUD page, rail panels, palette, Michroma and Chakra Petch fonts) | AURIX Core in WebGL2, AURIX palette (graphite, cyan, violet), Sora |
| Chat UI (`ChatArea`, `InputArea`, `MessageBubble`, `MicButton`, `SpeakMessageButton`, `SystemPanel`, `XRayFooter`, `StreamingDots`) | `aurix/conversation`: one send engine for Home and Conversations, new message and composer components |
| Settings page (981 lines) | Settings section with a section index; the settings that did nothing (font size, the local-only memory toggles) are gone |
| Dashboard, Logs and Get Started pages; dead desktop panels; unused shadcn primitives | System and Activity sections; dead code removed |
| Analytics (PostHog), the opt-in dialog that asked for a name and email, the public savings leaderboard upload (Supabase) | Removed. Nothing leaves the computer except requests to the model provider you chose |
| OpenJarvis icons, names in window, tray, installer, PWA, deep-link scheme, API path `/v1/jarvis` | AURIX icon set from one SVG source, AURIX names throughout, `/v1/aurix` |

## What is new

**Shell.** Title bar with the AURIX mark, the eight sections, a live presence
of the Core on every section except Home (state colour and label), the model
button (opens the model menu, Ctrl+K), microphone status, the approval count
on Activity, and window controls in the desktop app. An offline banner appears
when the backend stops answering. Health is checked every 30 s and on focus;
approvals every 10 s while the window is visible; nothing else polls.

**AURIX Core.** See the next section.

**Sections.**

| Section | What it does, all against the real backend |
|---|---|
| Home | The Core full-bleed behind the current exchange (your last turn, AURIX's reply as it streams), the state label and detail, "Now" (phase, elapsed time, running tools, recent log), and the dock: microphone and text input. A spoken turn is sent as soon as it is transcribed |
| Conversations | All conversations grouped by day, full-text search over titles and every message with a snippet around the match, rename, delete with confirmation, markdown, code with copy, maths, tool runs, research sources, copy, read aloud, model and timing line |
| Memory | Everything stored, newest first, with filter and paging, Forget, Remember something, Try recall (shows what an answer would use), Learn from files, and the recall settings. If the backend cannot run memory it says why and offers nothing that would fail |
| Agents | Agents with status, create from a template, run, pause, resume, recover, delete, talk to an agent (streaming), its tasks and runs; the full upstream agent workshop is one click away |
| Tools | Every tool by category with search, key status and key forms; connected sources with sync status, Sync now and Disconnect; "Connect a source" opens the upstream connection flow |
| System | Live CPU (trace and per-core), GPU, memory, disk, network and battery every 2 s over SSE; models (click to use); local-model counts; backend address and reachability |
| Activity | Waiting for you (approvals with risk, details, Allow and Deny), This session (requests, tool runs, errors; filter, copy, clear), Agent runs (traces with step timings) |
| Settings | Models and keys (secure OS storage in the desktop app; in a browser, which providers the backend offers), voice, Core effects, motion and frame-rate readout, time zone, connection and the desktop model source, memory status, export, import and delete conversations, about |

Two upstream flows keep their own layout inside the AURIX shell until
Milestone 4 rebuilds them: the agent workshop (`/agents/advanced`) and the
source connection wizard (`/tools/sources`). Each says so in its header.

**Backend.** `GET /v1/memory/items` (list with filter and paging, read-only
connection) and `DELETE /v1/memory/items/{id}`; the system stream moved to
`/v1/aurix/system/stream`; the default persona introduces itself as AURIX.

## Rendering technology

The Core is a custom WebGL2 renderer (GLSL ES 3.0, about 1,500 lines in
`frontend/src/aurix/core/`) with no engine dependency. A general 3D engine
such as Three.js would add a large dependency for four draw calls; owning the
frame loop directly is what makes the power rules below possible.

Four additive passes per frame:

1. **Light core**: a full-screen pass with layered noise plasma and a halo
   standing in for bloom; brightness, radius and colour carry the state.
2. **Wave ring**: 64 spectrum bands (log-spaced, low frequencies at the top,
   mirrored left and right, smoothed across neighbours) bend the ring; it
   follows the microphone while listening, AURIX's voice while speaking and
   arriving text while responding.
3. **Orbit arcs**: four arcs drawn in 3D with perspective and a comet tail;
   while executing, one bright arc per running tool.
4. **Particle shell**: 6,000 points (3,200 balanced, 1,200 minimal) on a
   sphere with differential swirl and simplex-noise displacement, swelling,
   swirling inward or scattering by state.

Every parameter eases exponentially towards the state's target, and the
phases (swirl, breath, noise, arcs) are integrated per frame, so a change of
speed never makes the scene jump. A Canvas2D renderer draws the same states
when WebGL2 is missing, and a lost WebGL context is recovered.

| State | Driven by (real app state) | What you see |
|---|---|---|
| Standing by | nothing in progress | slow breathing, drifting particles, 30 fps cap |
| Listening | microphone recording; its live spectrum | the shell swells with your volume, the ring follows your voice |
| Thinking | request sent, no text yet; or transcribing | violet-blue light, arcs speed up, particles swirl inward |
| Responding / Speaking | text arriving / voice playing; token rate or voice spectrum | the core pulses, the ring follows the text or the voice |
| Executing | tool-call events | one bright arc per running tool; the tool is named |
| Error | failed request, offline backend, microphone or voice failure | coral light, particles scatter and settle; the label says what failed |

Power rules: the loop runs only while the window is visible and the Core is
on screen; idle and error are capped at 30 fps; other sections draw no frames
at all; reduced motion (system setting or Settings) draws one still frame per
state change; Settings offers Full, Balanced and Minimal effects and a
frame-rate readout. `window.__aurixCore` publishes live statistics for
measurement.

The audio inputs are channels (`attachTap('input' | 'output')`) fed today by
the recorder's microphone stream and the reply audio element. Milestone 3's
streaming voice engine plugs into the same two channels.

## Verified in the running app

States reached by the walkthrough, in order, each by the real app
(`results.json` holds the sequence with timestamps):

| State | How it was reached | Screenshot |
|---|---|---|
| Standing by | app open, model selected | [01](screenshots/m2/01-home-idle.webp) |
| Listening | microphone button; Chromium's fake capture device (a tone) | [02](screenshots/m2/02-listening.webp) |
| Thinking | the recording being transcribed by faster-whisper; a typed question to Claude | [03](screenshots/m2/03-thinking-transcribing.webp), [04](screenshots/m2/04-thinking.webp) |
| Executing | Claude calling `web_search` through the orchestrator | [07](screenshots/m2/07-executing.webp) |
| Error | the chat request refused on the network | [09](screenshots/m2/09-error.webp) |
| Responding | a token stream replayed slowly by the test fixture `replay_sse.py` (see below) | [05b](screenshots/m2/05b-responding-token-stream.webp) |

The orchestrator agent returns its answer in one piece (Milestone 3 adds a
streaming agent loop), so with the real model Responding lasts one frame; the
recorded sequence shows it, and the fixture holds it long enough for a
screenshot. Speaking with a voice needs a text-to-speech engine, which this
test machine does not have; the Speaking state is wired to the reply audio and
arrives for real with Milestone 3's voice worker.

Every section, the model menu, a narrow window (1000×760) and the effect
levels: screenshots 06–25. Navigation was done in the app (no reloads), so the
session log in Activity shows the walkthrough's real requests.

## Performance

The measurements below come from the test machine: a Raspberry Pi 5 running
headless Chromium at 1440×900. Chromium cannot use its GPU, so WebGL runs in
SwiftShader, Chromium's software renderer, on the CPU. Two things follow from
that:

- The app's own cost (JavaScript on the main thread) is measured exactly.
- The Core's drawing cost here is CPU time that the RTX 4060 takes off the CPU
  completely, and its frame rates are far below what a GPU draws.

60 fps on the RTX 4060 is the design target. It is not measured yet, because
that needs the Windows build (see below).

**Per state**, from the walkthrough with Full effects. The Core's own counter
covers one second, and Listening and Thinking were read within a second of
being entered:

| State | Frame cap | Frames a second here | Main thread per frame |
|---|---|---|---|
| Standing by | 30 | 14–15 | 0.3 ms |
| Listening | 60 | 6–15 | 0.2 ms |
| Thinking | 60 | 5–14 | 0.2 ms |
| Executing | 60 | 13 | 0.2 ms |
| Error | 30 | 11 | 0.3 ms |
| Responding (replayed stream) | 60 | 13 | 0.5 ms |

**At rest**, from [`scripts/aurix/idle_cpu.py`](../../scripts/aurix/idle_cpu.py),
over 30 s per view. CPU is the sum over all browser processes, in % of one
core:

| View | CPU | Main thread | Frames a second |
|---|---|---|---|
| Blank page, for comparison | 0.8 % | 0.0 % | 0 |
| Home, Full effects (6,000 particles) | 368.5 % | 2.8 % | 16.7 |
| Home, Minimal effects (1,200 particles) | 372.2 % | 2.9 % | 24.4 |
| Home, reduced motion | 0.4 % | 0.1 % | 0 |
| Conversations (every section without the Core behaves the same) | 0.4 % | 0.1 % | 0 |

No view caused a layout, a style recalculation or a running CSS animation in
30 s.

What the numbers say:

- **The app itself is cheap.** Updating the Core takes 0.2–0.5 ms of main
  thread per frame, which is about 3 % of one core at rest on Home.
- **Every other section is free.** The walkthrough counted 0 animation frames
  a second on all ten other screens. A hidden window and reduced motion also
  draw 0 frames.
- **The rest of the 370 % is SwiftShader**, which draws the Core on the CPU.
  - The full-window light-core pass dominates, so the particle count barely
    matters here.
  - Minimal draws about 45 % more frames for the same CPU, so each frame
    costs about 30 % less.
  - On a graphics card this work leaves the CPU.

Two problems were found by these measurements and fixed before this report:

- The title bar's presence dot breathed with a CSS animation while idle. That
  kept Chromium compositing every frame on every section, costing 284 % of a
  core here. It now stays still while idle and animates only while AURIX is
  thinking or running a tool.
- Minimal effects now also draws at three quarters of the window's resolution,
  since the light core's cost follows pixels rather than particles.

## Tests

**Frontend.** 221 tests in 33 files pass (Vitest). TypeScript is clean and
the production build passes. The new tests cover:

- the Core's state targets, easing and frame budget;
- the spectrum shaping and particle seeds;
- the driver's power rules;
- the signal channels;
- the send engine, with a streamed reply, an unreachable backend and a busy
  turn;
- messages, conversation search and grouping, and the shared UI parts;
- Settings in the browser and in the desktop app.

**Backend.** The full suite ran on the test machine, one test at a time, with
CI's marker filter (`not live and not cloud and not hub`): 9,916 passed, 216
skipped and 51 failed. Ruff check and format are clean.

The 51 failures all fail in the same way on the commit before Milestone 2
(checked in a separate worktree of `9e336594`). They come from this machine,
not from AURIX:

- 50 need the Rust extension `openjarvis_rust`, which is not built here:
  memory storage and retrieval, the memory CLI, the loop guard and the Rust
  bridge.
- 1 needs `npm install` for the WhatsApp bridge, which fails here.

GitHub CI builds the Rust extension, and with it the full suite passed on
Linux for the Milestone 1 commit.

During this run, two tests showed that the new persona had dropped an
upstream safeguard (issue #540): the explicit statement that the assistant is
not Claude, ChatGPT or Gemini, which stops distilled local models from
claiming those names. The safeguard is back, in a form that stays honest when
Claude does answer: AURIX names itself as AURIX, and names its model if asked.

## Windows desktop build

**Not built yet.** The desktop app (Tauri 2 with WebView2) is compiled only on
GitHub's Windows runners, because the test machine has no Rust toolchain.
GitHub refuses to start that job:

> The job was not started because your account is locked due to a billing
> issue.

On the Milestone 1 commit (`9e336594`) the other jobs still ran and passed:
frontend tests and build, the backend suite on Linux with the Rust extension,
and the backend tests on Windows. Only the installer job was refused. For the
Milestone 2 commit GitHub refused every job, so CI has not checked it yet.

So far the AURIX interface has been verified in Chromium against the real
backend, and it is deployed to the Pi. The Windows desktop app with this
interface has not been compiled or run, and the 60 fps target on the RTX 4060
is not measured.

To finish this step, either:

- clear the lock under GitHub Settings, Billing and plans, then re-run the
  "Windows installer" job of the latest "AURIX build" run; or
- build on the PC with Node 22, Rust stable and the Visual Studio C++ build
  tools: in `frontend`, run `npm ci`, then `npx tauri build --bundles nsis`.

## Upgrading from an earlier build

- Conversations and settings stay where they were (browser storage under the
  same keys), so they carry over.
- The desktop app now keeps cloud keys in the operating system's secure
  storage under the name "AURIX Cloud Keys" (before: "OpenJarvis Cloud Keys").
  A key saved by an earlier desktop build has to be entered once more in
  Settings, Models.

## Remaining for Milestone 3

- Voice worker on the PC's GPU: streaming speech recognition (faster-whisper),
  Chatterbox Multilingual voices with Kokoro or Piper as fallback.
- Streaming listen and speak endpoints; a streaming agent loop with
  cancellation, so replies with tools stream token by token.
- Voice engine in the app: voice activity detection, push-to-talk, continuous
  conversation, barge-in (interrupt AURIX by speaking), stop and mute, input
  and output device choice; the Core's input and output channels are already
  in place for it.
- Server-side conversations (with import of the ones in browser storage), so
  text and voice share one history across devices.
- Voice settings: voice, speed, language (auto, German, English), end-of-speech
  delay.
- Milestone 4 then rebuilds the two hosted upstream flows (agent workshop,
  source connection), adds attachments, regenerate and edit, personality
  settings and the wake word.
