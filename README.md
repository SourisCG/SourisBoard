# SourisBoard

SourisBoard is a local-first knowledge and whiteboard app for Windows and Linux. Notes, drawings, and canvases live in a plain folder that you own; the app adds editing, search, optional Google Drive backup, and live drawing collaboration.

**English** · [Español](README.es.md)

> **Status: Phase 0 in progress.** SourisBoard is not ready for daily use or production data. "Done" below means the foundation exists in the repository, not that a feature has shipped.

## What SourisBoard aims to be

SourisBoard is designed as a calm workspace for thinking and drawing:

- Write notes in portable Markdown.
- Sketch and diagram with Excalidraw.
- Organize ideas on React Flow canvases.
- Find everything with a local SQLite FTS5 index.
- Back up selected content to a personal Google Drive.
- Collaborate on drawings live, directly between peers.

The target is a desktop app that works offline first and treats the cloud as optional.

## Current status

| Area                       | Status      | Details                                                                                                                                                                  |
| -------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Frontend design foundation | Done        | React and TypeScript UI foundation, design tokens, base components, custom titlebar shell, onboarding and workspace screens, English/Spanish strings, light/dark themes. |
| Core vault primitives      | Done        | `souris-core` implements vault markers, create/open/detect/move, an external vault registry, deterministic atomic writes, and unit/integration tests.                    |
| Bilingual documentation    | Done        | English and Spanish README, contributor, security, changelog, and `docs/` pages.                                                                                         |
| Desktop integration        | In progress | Tauri 2 host, Rust command bridge, frontend entry point, and the end-to-end app shell are still being wired.                                                             |
| Notes, drawings, canvases  | Planned     | Milkdown, Excalidraw, and React Flow are part of the product design but are not integrated yet.                                                                          |
| Search                     | Planned     | The SQLite FTS5 index is planned and will live outside the vault.                                                                                                        |
| Google Drive sync          | Planned     | Bidirectional, selective sync with OAuth PKCE and the `drive.file` scope.                                                                                                |
| Live collaboration         | Planned     | P2P WebRTC with Yjs, own rooms, Cloudflare signaling, static share page, optional TURN.                                                                                  |
| Packaging and releases     | Planned     | No Windows/Linux installers or signed builds are available.                                                                                                              |

## Product principles

- **Local-first.** The app must remain useful with no account and no network connection.
- **Plain files.** A vault is a normal folder of Markdown, Excalidraw, and JSON files.
- **Git-friendly.** Writes are deterministic and atomic so diffs reflect real changes.
- **Optional cloud.** Google Drive backup and live collaboration are opt-in features.
- **Bilingual.** The app and documentation are maintained in English and Spanish.
- **Accessible by default.** Radix primitives and keyboard-friendly UI patterns are preferred.

## Technology

| Layer               | Choice                                     | Phase 0 status           |
| ------------------- | ------------------------------------------ | ------------------------ |
| Desktop shell       | Tauri 2 + Rust                             | Being wired              |
| User interface      | React + TypeScript                         | Foundation present       |
| Styling             | Pure CSS Modules and design tokens         | Foundation present       |
| Headless primitives | Radix UI                                   | In use for core overlays |
| Note editor         | Milkdown                                   | Planned                  |
| Drawings            | Excalidraw                                 | Planned                  |
| Canvas              | React Flow                                 | Planned                  |
| Search index        | SQLite FTS5                                | Planned                  |
| Drive sync          | Google Drive API, OAuth PKCE, `drive.file` | Planned                  |
| Collaboration       | WebRTC + Yjs                               | Planned                  |
| Typography          | Poppins + Inter                            | In use                   |
| Accent              | Violet                                     | In use                   |

The visual direction is AppFlowy-inspired: a quiet surface, a violet accent, light and dark themes, and a custom titlebar rendered in the webview.

## Vault format

A **vault** is a plain folder that SourisBoard can open. The target layout is:

```text
my-vault/
  .sourisboard/
    vault.json
  notes/
    *.md
  drawings/
    *.excalidraw
  canvases/
    *.canvas.json
  assets/
  .trash/
```

- `.sourisboard/vault.json` is the marker that identifies the folder as a vault.
- `notes/`, `drawings/`, `canvases/`, and `assets/` hold user content.
- `.trash/` is reserved for recoverable deletions.
- The SQLite index, sync state, and multi-vault registry live outside the vault in app-managed storage, never inside the vault.

The marker currently stores a stable UUID, the vault name, and the format version. The current core creates the marker and the four content directories; `.trash/` and the index are not implemented yet. See [Architecture](docs/en/architecture.md) for the data model.

## Documentation

| English                                       | Español                                      |
| --------------------------------------------- | -------------------------------------------- |
| [Getting started](docs/en/getting-started.md) | [Primeros pasos](docs/es/getting-started.md) |
| [Architecture](docs/en/architecture.md)       | [Arquitectura](docs/es/architecture.md)      |
| [Development](docs/en/development.md)         | [Desarrollo](docs/es/development.md)         |
| [Testing](docs/en/testing.md)                 | [Pruebas](docs/es/testing.md)                |
| [Roadmap](docs/en/roadmap.md)                 | [Hoja de ruta](docs/es/roadmap.md)           |
| [Contributing](CONTRIBUTING.md)               | [Contribuir](CONTRIBUTING.es.md)             |
| [Security](SECURITY.md)                       | [Seguridad](SECURITY.es.md)                  |
| [Changelog](CHANGELOG.md)                     | [Registro de cambios](CHANGELOG.es.md)       |

Documentation is maintained in matching English/Spanish pairs. If you change one language, update the other in the same pull request.

## Development quick start

Prerequisites: Node.js 20 or newer and pnpm. Rust stable and the Tauri 2 system dependencies are required once the desktop host is wired.

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm dev
```

`pnpm dev` starts the Vite dev server on port 1420. The full desktop app is not runnable yet.

Common checks:

```bash
pnpm build
pnpm lint
pnpm test
cargo test
cargo clippy
```

Rust commands currently cover the `souris-core` workspace only. Tauri integration is still being wired, and some frontend checks may fail while Phase 0 is in progress. See [Development](docs/en/development.md) and [Testing](docs/en/testing.md) for the current baseline and troubleshooting.

## Security and privacy

SourisBoard is designed to keep your data local. A vault is not encrypted by the app, so anyone with access to the folder can read it. The search index can contain note text and must be protected with the app data directory. Network access is limited to optional features such as Google Drive sync and live collaboration. To report a vulnerability, follow [SECURITY.md](SECURITY.md); do not open a public issue with exploit details.

## License

SourisBoard is licensed under the GNU General Public License v3.0. See [LICENSE](LICENSE).
