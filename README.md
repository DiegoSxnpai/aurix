# AURIX

AURIX is a personal AI assistant for the Windows desktop that you talk to. It
listens, answers out loud, and lets you interrupt it, with text always
available and sharing the same conversation.

**Status: being built.** Milestone 1 (architecture and redesign plan) is in
[docs/aurix/](docs/aurix/). The interface currently in this repository is an
earlier prototype and is being replaced by the AURIX design in Milestone 2;
real voice conversation follows in Milestone 3.

## Builds

Every push to `main` runs [the build workflow](.github/workflows/jarvis.yml):
frontend tests, the backend test suite on Linux and Windows, then a Windows
installer, downloadable from the run's Artifacts section.

## Origin and license

AURIX started from [OpenJarvis](https://github.com/open-jarvis/OpenJarvis)
(Apache License 2.0). The first commit imports it unchanged; everything after
it is AURIX work. See [NOTICE](NOTICE) and [LICENSE](LICENSE).
