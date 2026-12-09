# Getting started

[README](../../README.md) · **English** · [Español](../es/getting-started.md)

This guide covers running SourisBoard from source during Phase 0. There is no installer or stable release yet.

## Before you start

SourisBoard is under active construction. The frontend design foundation and the `souris-core` vault primitives exist, but the Tauri host and the full app shell are still being wired. Expect incomplete behavior and failing checks while the foundation is assembled.

### Prerequisites

| Requirement                 | Why                                                                                                   |
| --------------------------- | ----------------------------------------------------------------------------------------------------- |
| Windows 10/11 or Linux      | Current target platforms                                                                              |
| Git                         | Clone the repository                                                                                  |
| Node.js 20 or newer         | Required by `package.json`                                                                            |
| pnpm                        | Package manager used by the repository                                                                |
| Rust stable                 | Required for the Rust workspace and, later, the Tauri host                                            |
| Tauri 2 system dependencies | Required once the desktop host is wired: WebView2 on Windows, WebKitGTK and related packages on Linux |

No environment variables are required for frontend development today. OAuth, Cloudflare, TURN, and signing credentials are not needed until their features are implemented.

## Get the repository

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
```

Expected: the repository is cloned and the shell is inside the project root. Run all commands from the repository root unless a section says otherwise.

## Install dependencies

```bash
pnpm install
```

Expected: pnpm installs the frontend dependencies from `pnpm-lock.yaml` and exits with code 0.

## Run the development server

```bash
pnpm dev
```

Expected: Vite starts on `http://localhost:1420/`. The port is fixed by `vite.config.ts`.

During Phase 0, the development server can start before the app shell is complete. If the page is blank or the frontend entry point is missing, the desktop UI is not wired yet.

## Build the frontend

```bash
pnpm build
```

Expected once wiring is complete: TypeScript type-checking passes and Vite writes the production build to `dist/`.

During Phase 0, the command can stop at the TypeScript check while the entry point, Node type definitions, and integration files are still being added. Treat the exact error as current work in progress, not as a released behavior.

## Run the checks

```bash
pnpm lint
pnpm test
cargo test
cargo clippy
```

Expected once Phase 0 is stable:

- `pnpm lint` exits with code 0 after ESLint and Stylelint pass.
- `pnpm test` runs the Vitest suite and exits with code 0.
- `cargo test` runs the Rust workspace tests and exits with code 0.
- `cargo clippy` completes without warnings.

Current baseline: the Rust tests for `souris-core` pass, Clippy is clean, and the frontend test suite passes. Frontend lint and build are still being stabilized. See [Testing](testing.md) for details and troubleshooting.

## Create your first vault (planned)

The intended first-run flow is:

1. Launch SourisBoard.
2. Create the default vault, create one in a custom folder, or open an existing folder.
3. SourisBoard writes `.sourisboard/vault.json` and the content directories.
4. The vault is added to the multi-vault registry and appears in recent vaults.

The vault core exists, but this flow is not available end to end until the Tauri commands and frontend entry point are wired. Do not create production data with the current build.

## Where data lives

- User content lives inside the vault folder: notes, drawings, canvases, and assets.
- The SQLite search index and synchronization state will live outside the vault in app-managed storage.
- The multi-vault registry lives outside the vault in the platform configuration directory, in `vaults.json`.
- The exact platform paths are not finalized and will be documented when the host is wired.

Because the vault is plain files, you can move or copy it with normal file tools. The marker is the source of truth for the vault identity.

## Troubleshooting

| Symptom                                               | Likely cause                                                            | Action                                                                                                |
| ----------------------------------------------------- | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm: command not found`                             | pnpm is not installed or not on `PATH`.                                 | Install pnpm and reopen the shell.                                                                    |
| Node version is rejected                              | Node.js is older than 20.                                               | Install Node.js 20 or newer.                                                                          |
| `Port 1420 is already in use`                         | Another dev server is running.                                          | Stop the other process or dev server, then run `pnpm dev` again.                                      |
| Vite starts but the UI is blank                       | The frontend entry point or app shell is not wired yet.                 | Confirm you are on the latest Phase 0 commit; this is expected until integration lands.               |
| `pnpm build` fails in TypeScript                      | Incomplete Phase 0 configuration or entry files.                        | Read the first error, check the current branch, and do not assume the build is supported yet.         |
| `pnpm lint` fails                                     | The frontend lint baseline is being stabilized.                         | Run the command from the repository root and use the output as a worklist; see [Testing](testing.md). |
| `cargo test` or `cargo clippy` cannot find a manifest | You are not in the repository root.                                     | Change to the repository root, where `Cargo.toml` lives.                                              |
| A vault action returns `not_tauri`                    | The frontend is running in a browser instead of the Tauri desktop host. | Use the desktop shell once it is wired; browser-only development cannot perform vault operations.     |
| Permission denied when opening a vault                | The selected folder is not readable or writable by your user.           | Choose a folder you own or fix its permissions.                                                       |

If a check fails, include the full command, the first error, your OS, and the Node/Rust versions when asking for help. Never paste OAuth tokens, room keys, or personal vault contents.

## Next steps

- Read the [Architecture](architecture.md) overview.
- Follow the [Development](development.md) workflow.
- Review the [Testing](testing.md) strategy and current baseline.
- Check the [Roadmap](roadmap.md) for what is planned.
