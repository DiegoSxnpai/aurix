# J.A.R.V.I.S. on OpenJarvis

Documentation for turning OpenJarvis into the J.A.R.V.I.S. desktop assistant.

| Document | Contents |
|---|---|
| [01-audit.md](01-audit.md) | Milestone 1: what exists, gap analysis per requirement, technical risks |
| [02-architecture-and-roadmap.md](02-architecture-and-roadmap.md) | Target architecture, open decisions, milestone plan with verification |
| [03-visual-identity.md](03-visual-identity.md) | Milestone 2: palette, type, layout, the core's layers and states, performance rules, live system API |
| [04-milestone-2-report.md](04-milestone-2-report.md) | Milestone 2: what changed, how it was verified, known limitations |

Status: Milestones 1 and 2 complete; Milestone 2 awaits a test of the Windows installer on the PC.
Decisions recorded: runs on the Windows PC, GitHub fork + CI builds, Claude as default model,
Chatterbox voice on the RTX 4060.
Next: Milestone 3 (voice and conversations).

## Getting the Windows installer

Every push to the `jarvis` branch runs `.github/workflows/jarvis.yml`: frontend tests and build,
the full backend suite on Linux, the new backend tests on Windows, then the NSIS installer.
Download it from the run's **Artifacts** section (`JARVIS-windows-x64-installer`).
On first launch the app downloads its backend from the same branch into `%USERPROFILE%\JARVIS`
(git must be installed).
