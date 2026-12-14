# Getting started

[README](../../README.md) · **English** · [Español](../es/getting-started.md)

This guide covers running SourisBoard from source and creating your first vault. Unsigned AppImage, deb, rpm, and NSIS `.exe` artifacts can be built and published to a GitHub Release with the manual [release workflow](../../.github/workflows/release.yml), though builds are currently unsigned. For a feature-by-feature walkthrough, see the [User guide](user-guide.md).

## What you need

SourisBoard is in early development. The desktop host, vaults, notes, drawings, canvases, search, Google Drive, and collaboration are implemented in the repository. The manual release workflow builds unsigned desktop installers with smoke tests and SHA-256 checksums. Code signing, an updater, a public release, and full live validation of the external services are still pending.

### Prerequisites

| Requirement                 | Why                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------- |
| Windows 10/11 or Linux      | Current development platforms                                                         |
| Git                         | Clone the repository                                                                  |
| Node.js 20 or newer         | Required by `package.json`; CI uses Node.js 22                                        |
| pnpm                        | Package manager used by the repository and CI                                         |
| Rust stable                 | Required for the Tauri host, `souris-core`, and `souris-drive`                        |
| Tauri 2 system dependencies | WebView2 and MSVC build tools on Windows; WebKitGTK/GTK development packages on Linux |

On Debian/Ubuntu, the CI installs these packages for a Linux build:

```bash
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev \
  libappindicator3-dev \
  librsvg2-dev \
  patchelf \
  libgtk-3-dev \
  libsoup-3.0-dev \
  build-essential \
  curl \
  wget \
  file
```

See the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for current platform instructions. No environment variables are required for local use. Google Drive, Cloudflare, and TURN credentials are only needed when you configure those optional features.

## Clone and install

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
```

Expected: pnpm installs the root app plus the `packages/collab`, `share`, and `infra/cloudflare` workspace projects from the lockfile and exits with code 0.

## Run the desktop app

```bash
pnpm tauri dev
```

Expected: Tauri starts the Vite dev server on `http://localhost:1420/` and opens the SourisBoard window. The first Rust compile can take several minutes.

The custom titlebar uses Tauri window controls, so minimize, maximize, restore, and close need the desktop window. If you only need to work on shared React components, `pnpm dev` starts Vite in a browser, but vault and file features return `not_tauri`.

## Create your first vault

The first-run screen offers:

1. **Create default vault** — creates `SourisBoard` under your Documents folder, or under your home folder if Documents is unavailable.
2. **Create vault** — choose a folder. SourisBoard creates the folder if needed.
3. **Open folder as vault** — open an existing vault by selecting its root folder.

Creating a vault writes `.sourisboard/vault.json` and the content directories `notes/`, `drawings/`, `canvases/`, and `assets/`. An existing non-empty folder is allowed, so a Git checkout can become a vault; a folder that already contains a vault marker is opened instead of overwritten.

After a vault is open, use the vault menu at the top of the sidebar to switch vaults, create another vault, open a folder as a vault, move the current vault, remove it from the registry, or close it. Removing a vault only removes the registry entry; it does not delete your files. Moving a vault preserves its marker and ID.

The last opened vault is restored on the next launch. The vault registry lives outside the vault in the app configuration directory, in `vaults.json`.

## Create your first content

### Note

1. Select **Notes** in the sidebar.
2. Select **New note**.
3. Enter a title and, optionally, a vault-relative folder such as `notes/projects`.
4. Start writing in the editor.

New notes are created as `# Title` Markdown files. If a title already exists, SourisBoard adds `-2`, `-3`, and so on. The editor saves automatically after a short pause; `Ctrl+S`/`Cmd+S` saves immediately. Use `Ctrl+N`/`Cmd+N` for a new note and `Ctrl+P`/`Cmd+P` or `Ctrl+K`/`Cmd+K` to focus search.

Search runs after you type at least two characters. The side panel shows backlinks and tags for the open note.

### Drawing

1. Select **Drawings** in the sidebar.
2. Select **New drawing**.
3. Enter a title and create the `.excalidraw` scene.

Changes save automatically. Use the collaboration button in the drawing header to create or join a live room. Room setup is described in [Collaboration](collaboration.md).

### Canvas

1. Select **Canvases** in the sidebar.
2. Select **New canvas**.
3. Open the card palette, add notes or drawings, and connect cards by dragging between handles.
4. Double-click a card to open the linked note or drawing.

Canvas changes save automatically. Switching sections flushes unsaved note, drawing, or canvas changes first.

## Optional features

- [Live collaboration](collaboration.md): configure a domain, Cloudflare Workers, and the signaling Worker.
- [Google Drive](google-drive.md): create a Google Cloud OAuth desktop client and connect a Drive account.

Both features are implemented, but they are not validated against live production accounts or deployments in CI. Test with non-critical data first.

## Run the checks

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
pnpm i18n:check
pnpm docs:check
```

Expected: ESLint, Stylelint, TypeScript, Vitest, the Rust workspace tests, Clippy, locale parity, and documentation parity all pass. The current suites contain 601 frontend tests, 506 Rust tests, and 46 Worker protocol tests, plus Playwright end-to-end, accessibility, and visual regression coverage. See [Testing](testing.md) for details.

Additional builds:

```bash
pnpm --dir share build
pnpm --dir infra/cloudflare typecheck
pnpm --dir infra/cloudflare test
```

## Where data lives

- **Vault:** notes, drawings, canvases, assets, `.sourisboard/vault.json`, and `.trash/`.
- **App configuration directory:** `vaults.json` (registry), `indexes/<hash>.sqlite3` (one FTS5 index per vault), and `drive.json` (Drive settings and unresolved conflicts).
- **App data directory:** `drive/<vault-id>.sqlite3` (Drive sync manifest and base state).
- **OS keychain:** Google Drive access and refresh tokens, under the `sourisboard-drive` service.
- **Browser local storage:** theme, language, collaboration identity, collaboration server, and a cached copy of the Drive client ID.

The exact platform directories are resolved by Tauri for the `dev.souriscg.sourisboard` application identifier. They are outside the vault and must be protected like user content.

## Troubleshooting

| Symptom                                      | Likely cause                                                                         | Action                                                                                           |
| -------------------------------------------- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| `pnpm: command not found`                    | pnpm is not installed or not on `PATH`.                                              | Install pnpm and reopen the shell.                                                               |
| Node version is rejected                     | Node.js is older than 20.                                                            | Install Node.js 20 or newer.                                                                     |
| `Port 1420 is already in use`                | Another Vite or Tauri dev server is running.                                         | Stop the other process, then run `pnpm tauri dev` again.                                         |
| Tauri build fails on Linux                   | WebKitGTK, GTK, or libsoup development packages are missing.                         | Install the packages listed above or follow the Tauri prerequisites.                             |
| Tauri build fails on Windows                 | WebView2 or MSVC build tools are missing.                                            | Install the Visual Studio C++ build tools and WebView2 runtime.                                  |
| The browser shows `not_tauri`                | You used `pnpm dev` without the Tauri host.                                          | Run `pnpm tauri dev` for vault and file features.                                                |
| `pnpm tauri dev` opens no window             | The Rust build failed or the frontend did not start.                                 | Read the first error in the terminal; run `pnpm build` and `cargo check --workspace` separately. |
| Vault creation is rejected                   | The folder contains an existing marker or is not a directory.                        | Use **Open folder as vault** for an existing vault, or choose another folder.                    |
| Move target is rejected                      | The destination is the same folder, inside the vault, a file, or a non-empty folder. | Choose a missing path or an empty directory.                                                     |
| A note or drawing reports `content_conflict` | The file changed on disk after it was opened.                                        | Use **Reload** to load the disk version or **Overwrite** to keep the editor version.             |
| Google Drive says a client ID is missing     | No OAuth client ID is saved.                                                         | Follow [Google Drive setup](google-drive.md).                                                    |
| Collaboration says the server is not set     | No collaboration base URL is configured.                                             | Set it in **Settings**, as described in [Collaboration](collaboration.md).                       |
| Signaling is offline                         | The Worker route, domain, or network is unavailable.                                 | Check `https://<domain>/healthz` and the Worker route.                                           |
| `pnpm docs:check` reports a broken link      | A relative path or language pair is wrong.                                           | Fix the link or add the matching file in the other language.                                     |

Never paste OAuth tokens, room keys, client secrets, or personal vault contents into an issue.

## Next steps

- Read the [User guide](user-guide.md) for day-to-day behavior.
- Read [Architecture](architecture.md) for the system design.
- Follow the [Development](development.md) workflow.
- Review [Testing](testing.md) and the [Roadmap](roadmap.md).
