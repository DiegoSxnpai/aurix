# AURIX

AURIX is a personal AI assistant for the Windows desktop that you talk to. It
listens, answers out loud, and lets you interrupt it, with text always
available and sharing the same conversation.

**Status: being built.** Milestone 1 (architecture and plan) and Milestone 2 (the
AURIX interface) are done; reports are in [docs/aurix/](docs/aurix/). Real voice
conversation (streaming speech in and out, interruption, conversation mode)
follows in Milestone 3. Until then the microphone records a whole utterance and
the backend transcribes it.

![AURIX Home](docs/aurix/screenshots/m2/01-home-idle.webp)

## What is in the app

- **Home**: the AURIX Core, a WebGL2 scene whose six states (standing by,
  listening, thinking, responding or speaking, executing, error) follow what
  the app is really doing; the current exchange; what is running now.
- **Conversations**: every conversation, full-text search, markdown and code,
  streaming replies, rename and delete.
- **Memory**, **Agents**, **Tools**, **System**, **Activity** (approvals,
  session log, agent runs) and **Settings**.

## Run it from source

```bash
uv sync
cd frontend && npm ci && npm run build && cd ..
uv run jarvis serve
```

Then open http://127.0.0.1:8000. `npm test` runs the frontend tests and
`uv run pytest tests` the backend tests.

## Builds

Every push to `main` runs [the build workflow](.github/workflows/aurix.yml):
frontend tests, the backend test suite on Linux and Windows, then a Windows
installer, downloadable from the run's Artifacts section.

## Origin and license

AURIX started from [OpenJarvis](https://github.com/open-jarvis/OpenJarvis)
(Apache License 2.0). The first commit imports it unchanged; everything after
it is AURIX work. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
