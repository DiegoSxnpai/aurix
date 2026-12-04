# 03 — Visual identity and HUD

Status: implemented in Milestone 2 (`frontend/src/jarvis/`).

## Intent

J.A.R.V.I.S. should read as an instrument, not a chat app. One element carries the
character: the **core**, a layered lens at the centre of the screen whose every motion is
caused by something real. Everything around it stays quiet: thin lines, dark glass,
plain sentence-case text.

All artwork is original. No film stills, logos, fonts or sounds from Marvel properties are
used, and the core is not a copy of the film's arc reactor or HUD.

## Tokens

| Token | Value | Use |
|---|---|---|
| Void | `#02060A` | Page background. A blue-black, so cyan light reads as projected. |
| Deep | `#06111A` | Surfaces under glass. |
| Arc cyan | `#5FE3FF` | Primary light: lines, active text, meters. |
| Electric blue | `#1F8FFF` | Depth and the thinking state; replaces the upstream purple accent. |
| Ice white | `#E6F6FF` | Main text. |
| Amber | `#FFB547` | Executing, high load, warnings. Used sparingly. |
| Fault | `#FF5A3C` | Errors and the offline state. |

Secondary text `#8FB3C4` and tertiary text `#5F8396` both keep at least 4.5:1 contrast on
the void background. Tokens live in `frontend/src/jarvis/theme.css` and override the upstream
`--color-*` variables, so existing pages (Settings, Agents, Logs, Data sources) adopt the
palette without per-page changes.

**Single theme.** The light and system themes were removed (Settings and sidebar toggles);
the brief asks for a very dark interface and a light variant would halve the design and test
surface. The stored `theme` setting is kept for compatibility and ignored.

## Type

- **Michroma** (bundled, `@fontsource/michroma`): the wordmark and the core's state word
  only. Wide, geometric, technical without imitating film lettering.
- **Chakra Petch** (bundled, `@fontsource/chakra-petch`, 400/500/600): everything else,
  including the conversation. Its squared terminals match the HUD lines; at 15 px it stays
  readable for long answers. Code keeps the monospace stack.
- Scale (px): 11 · 12.5 · 13 · 15 · 17. Labels are sentence case; no tracked-out capitals
  except the wordmark.

## Shape and surface

- Panels: translucent dark glass (`rgba(7,18,27,.62)`, no backdrop blur; see Performance), 1 px border at
  8 % cyan, 2 px radius, and two registration marks on opposite corners. No drop-shadow
  stacks, no gradients on panels.
- One light source: a faint electric-blue radial glow behind the core. The upstream grain
  layer was removed (it cost a full-screen blend for no information).
- Meters are 3 px hairlines that scale with `transform` (compositor only).

## Layout

```
┌ J.A.R.V.I.S. ─────────────────────────────── model ⌘K │ approvals │ – □ × ┐  title bar (drag region)
│            │                                   │ System                  │
│ conver-    │              ( CORE )             │  Processor  23%  ▮▮▯▮▮  │
│ sations    │            Standing by            │  Memory     39%  ────   │
│ (toggle)   │          claude-haiku-5-5         │  Graphics   61%  58 °C  │
│            │                                   │  Disk, Network          │
│            │   transcript (when a chat exists) │ Activity                │
│            │   [ Message J.A.R.V.I.S.      🎤 ]│  log of real events     │
└────────────┴───────────────────────────────────┴─────────────────────────┘
```

- Empty conversation: the core is large (up to 380 px) and centred.
- With messages: the core docks (92 px) above the transcript with its readout beside it.
- Below 1100 px the right rail becomes a drawer (gauge button); below 640 px the core shrinks.
- Every existing page remains reachable from the conversation sidebar.

## The core

Drawn in a 400-unit space, three technologies by cost:

| Layer | Radius | Drawn with | Driven by |
|---|---|---|---|
| Scale, marks, inner dashed ring, lens | 188 / 116 / 6 | static SVG | state colour only |
| Aperture: six segments | 137 | SVG in its own element, CSS rotation (compositor) | thinking: smooth turn; executing: 15° ratchet steps in amber |
| Dial: 120 ticks | 156+ | canvas | microphone or voice spectrum (log-spaced 90 Hz–10 kHz, mirrored); while text streams, a cursor that advances with each received chunk |
| Trace | 92 | canvas | microphone or voice waveform |

A one-off ring flare marks each state change.

### States and what causes them

| State | Label | Cause (only these) | Motion |
|---|---|---|---|
| Idle | Standing by | nothing active | none — static frame, 0 animation frames |
| Listening | Listening | `MediaRecorder` running on the microphone | spectrum + waveform of the actual mic stream |
| Thinking | Thinking | request sent, no token yet; speech being transcribed; voice being synthesised | aperture turns; elapsed seconds shown |
| Speaking | Responding / Speaking | tokens arriving (text) / TTS audio playing (voice) | token cursor / voice spectrum + waveform via `captureStream()` |
| Executing | Executing | at least one tool call with status `running` | amber aperture ratchets; tool names shown |
| Error | Error / Offline | stream error, research error, mic or transcription error, voice playback error (held 8 s, cleared by the next action); backend health check failing | static fault colour |

Priority when several are true: offline > error > listening > executing > voice speaking >
text responding > thinking > idle. The rules are one pure function, `deriveCore`
(`frontend/src/jarvis/state.ts`), covered by unit tests.

If voice plays in a browser without `captureStream()`, the core shows the speaking colour
without a waveform rather than inventing one.

## Performance rules

- Idle: no `requestAnimationFrame`, no CSS animation; the only periodic work is the system
  panel update every 2 s (only while the page is visible).
- The canvas loop runs only while a live signal exists (mic, voice, or tokens in the last
  ~0.5 s) and stops by itself.
- Hidden window: the browser stops animation frames; the system stream disconnects on
  `visibilitychange` and reconnects when visible.
- Analysis never plays audio: the mic tap is not connected to the speakers, and the voice
  tap copies the element's output instead of rerouting it.
- No `backdrop-filter`. A blur re-blurs everything behind an element on every repaint inside
  it (a caret blink, a telemetry update). Over the HUD's smooth gradient it is invisible, so
  it was removed: measured 64% → 3.4% of a core on the first-run dialog plus panels.
- `prefers-reduced-motion`: no aperture rotation, no flare, no size transitions; level
  displays stay because they are feedback, not decoration.

## Live system data

`GET /v1/jarvis/system` (one measured reading) and `GET /v1/jarvis/system/stream?interval=2`
(SSE, 1–30 s) report CPU total and per core, frequency, memory, system disk usage and I/O
rates, network rates, NVIDIA GPU (utilisation, VRAM, temperature, power via NVML), battery and
process count. Values that cannot be measured are `null` and the UI omits or dashes them; the
first reading of a stream has no rates. Sampling happens only while a client is connected.
