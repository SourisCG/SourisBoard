# Development

[README](../../README.md) · **English** · [Español](../es/development.md)

This page describes how to work on the SourisBoard repository, the conventions to follow, and the checks expected before a pull request.

## Status

SourisBoard is in early development. The repository contains:

- A Tauri 2 host and a React/TypeScript app shell.
- Vault lifecycle, notes, drawings, canvases, local search, Google Drive, and collaboration.
- A static share page and a Cloudflare Worker/Durable Object signaling service.
- Bilingual English/Spanish UI and documentation.
- Frontend, Rust, Worker, i18n, documentation, and CI checks.

The repository includes a manual release workflow that builds unsigned AppImage, deb, and NSIS artifacts. It does not yet contain code signing, an updater, a public release, Playwright end-to-end tests, visual regression tests, a graph view, or Excalidraw embedding inside notes. Do not present those as available.

## Prerequisites

- Node.js 20 or newer.
- pnpm.
- Rust stable with `rustfmt` and `clippy`.
- Tauri 2 system dependencies for the desktop build: WebView2 and MSVC build tools on Windows, or WebKitGTK/GTK development packages on Linux.

No environment variables are required for local development. Optional build-time variables such as `VITE_COLLAB_BASE_URL` have safe defaults. Secrets for OAuth, Cloudflare, TURN, or code signing must never be committed.

## Setup

```bash
pnpm install
pnpm tauri dev
```

`pnpm install` resolves the root app, `packages/collab`, `share`, and `infra/cloudflare` workspace projects. `pnpm tauri dev` starts Vite on port 1420 and opens the desktop app.

For browser-only UI work:

```bash
pnpm dev
```

The browser shell cannot perform vault, note, drawing, canvas, Drive, or collaboration operations that depend on Tauri commands.

## Repository map

| Path                          | Work that belongs here                                                                      |
| ----------------------------- | ------------------------------------------------------------------------------------------- |
| `src/components/`             | Shared UI primitives, editor wrappers, Drive cards, and their CSS Modules                   |
| `src/pages/`                  | Onboarding, notes, drawings, canvases, Drive, and the UI lab                                |
| `src/lib/`                    | Tauri boundary, notes/documents/Drive clients, theme, collaboration settings, scene helpers |
| `src/i18n/`                   | i18next setup and English/Spanish locale files                                              |
| `src/styles/`                 | Design tokens and global styles                                                             |
| `src/test/`                   | Vitest setup                                                                                |
| `src-tauri/`                  | Tauri host, capabilities, command handlers, keychain, loopback OAuth, Drive sync            |
| `crates/souris-core/`         | Vaults, registry, notes, documents, Markdown, FTS5 index, filesystem helpers                |
| `crates/souris-drive/`        | OAuth, Drive client, manifest, sync decisions                                               |
| `packages/collab/`            | Room, presence, Yjs/WebRTC session, Excalidraw binding                                      |
| `share/`                      | Static collaboration share page                                                             |
| `infra/cloudflare/`           | Signaling Worker, Durable Object, protocol tests                                            |
| `tests/e2e/`, `tests/visual/` | Reserved for Playwright and visual suites                                                   |
| `scripts/`                    | `check-i18n.mjs` and `check-docs.mjs`                                                       |
| `.github/workflows/`          | CI checks and the manual unsigned release packaging workflow                                |

See [Architecture](architecture.md) for the command surface and data model.

## Frontend conventions

- Use React function components and TypeScript. The compiler is strict; avoid `any`.
- Use the `@/` alias for imports from `src/`.
- Use pure CSS Modules. Do not add a CSS framework. Reuse the tokens in `src/styles/tokens.css` instead of hard-coding colors, spacing, or typography.
- Use camelCase class names; Stylelint enforces this convention.
- Use Radix primitives for dialogs, dropdown menus, tooltips, and other accessible overlays. Every icon-only control needs an accessible label.
- Keep user-facing text in `src/i18n/locales/en.json` and `src/i18n/locales/es.json`. Do not hard-code visible strings in components.
- Preserve bilingual behavior: detect the system language and fall back to Spanish for missing keys.
- Keep light and dark themes working. Theme preference is stored locally.
- Use Poppins for display text, Inter for UI text, and the existing mono stack for code.
- Keep the custom titlebar compatible with Tauri window controls and browser development.
- Keep autosave behavior consistent: notes currently save after 800 ms, drawings and canvases after 1000 ms. Saves include conflict detection and must not overwrite changed files silently.
- The note editor uses Milkdown Crepe; drawings use Excalidraw; canvases use React Flow. Lazy-load heavy editors where practical.
- The share page is a separate app. It must not gain vault, account, Drive, or analytics access.

## Rust conventions

- `souris-core` and `souris-drive` forbid unsafe code.
- Keep filesystem writes atomic through the shared atomic-write helper.
- Serialize registry, marker, and manifest data deterministically, with a trailing newline where the format expects it.
- Expose stable machine-readable error codes at the Tauri boundary.
- Validate vault-relative paths and reject absolute paths, parent traversal, NUL bytes, and symlinks that escape the vault.
- Use temporary directories in tests. Tests must never touch a real user vault, keychain, or Google account.
- Keep app state outside the vault: registry, index, sync checkpoints, and credentials do not belong in user content.
- Keep the Cargo workspace membership explicit. It currently includes `crates/souris-core`, `crates/souris-drive`, and `src-tauri`.
- Drive transfers are limited to 64 MiB per file and use the pure decision model in `souris-drive::sync`. Do not add hidden background sync.
- Never log access tokens, refresh tokens, room keys, or note content.

## Data safety rules

- Never write user files directly from the webview.
- Use atomic replacement for complete documents; do not leave partial writes.
- Keep serialized output deterministic so Git diffs reflect real changes.
- Use UTF-8 and LF line endings for notes.
- Do not write indexes, caches, sync state, logs, or credentials inside a vault.
- Recoverable deletion belongs in `.trash/`, not an immediate permanent delete.
- Treat existing non-empty directories carefully: vault creation may add files to an existing Git checkout, but must not overwrite user content.
- When moving a vault, preserve the marker and its ID, verify the copy, and only then remove the source.
- On conflict, preserve both versions. Never discard user content to make a sync simpler.

## Commands

Run from the repository root.

| Command                                                          | Purpose                                                 | Current baseline                                        |
| ---------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------------- |
| `pnpm install`                                                   | Install workspace dependencies from the lockfile.       | Passes.                                                 |
| `pnpm dev`                                                       | Start Vite on port 1420 for browser UI work.            | Starts Vite; vault features need Tauri.                 |
| `pnpm tauri dev`                                                 | Start the desktop app.                                  | Requires Tauri system dependencies.                     |
| `pnpm build`                                                     | Type-check and create the production frontend build.    | Passes.                                                 |
| `pnpm lint`                                                      | Run ESLint and Stylelint.                               | Passes.                                                 |
| `pnpm typecheck`                                                 | Run TypeScript without emitting files.                  | Passes.                                                 |
| `pnpm test`                                                      | Run the Vitest suite once.                              | Passes; 367 tests plus 1 expected failure in 34 files.  |
| `pnpm test:watch`                                                | Run Vitest in watch mode.                               | Development command.                                    |
| `pnpm test:coverage`                                             | Run Vitest with V8 coverage.                            | Development command.                                    |
| `cargo test --workspace --locked`                                | Run all Rust tests.                                     | Passes; 352 tests.                                      |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Lint the Rust workspace.                                | Passes clean in CI.                                     |
| `cargo fmt --all -- --check`                                     | Check Rust formatting.                                  | Passes in CI.                                           |
| `pnpm i18n:check`                                                | Verify English/Spanish locale key parity.               | Passes.                                                 |
| `pnpm docs:check`                                                | Verify documentation pairs and relative links.          | Passes when both languages are complete.                |
| `pnpm --dir share typecheck`                                     | Type-check the share page.                              | Passes.                                                 |
| `pnpm --dir share build`                                         | Build the static share page.                            | Writes `share/dist`; large chunk warnings are expected. |
| `pnpm --dir infra/cloudflare typecheck`                          | Type-check the Worker.                                  | Passes.                                                 |
| `pnpm --dir infra/cloudflare test`                               | Run Worker protocol tests.                              | Passes; 22 tests.                                       |
| `cargo deny check advisories bans licenses sources`              | Run the dependency policy if `cargo-deny` is installed. | CI runs the equivalent action.                          |

If a command is red, report the first error rather than masking it. Do not add new failures.

## Continuous integration

`.github/workflows/ci.yml` runs on pushes and pull requests:

- **Web** on Ubuntu and Windows: install, lint, typecheck, i18n check, docs check, test, and build.
- **Share:** typecheck and build `share`, then upload `share/dist`.
- **Worker:** typecheck and test `infra/cloudflare`.
- **Rust:** format check, Clippy with warnings denied, and `cargo test --workspace --locked`.
- **Security:** `pnpm audit --prod --audit-level=high`, RustSec audit, and `cargo-deny` for advisories, bans, licenses, and sources.

The JavaScript and Rust dependency audits are clean for the current tree, and security hardening is implemented for Drive sync safeguards, collaboration link validation, and Worker abuse limits.

Desktop packaging is configured and triggered manually. `src-tauri/tauri.conf.json` enables the `appimage`, `deb`, `rpm`, and `nsis` bundles. `.github/workflows/release.yml` runs only via `workflow_dispatch`, checks version consistency, builds unsigned artifacts on Linux and Windows, smoke-tests them, writes SHA-256 checksums, uploads workflow artifacts, and creates or updates the GitHub Release for the requested tag. Code signing, notarization, updater keys, and an updater endpoint remain owner tasks; no signing or updater secrets are configured.

## Localization

The app ships with English and Spanish. When adding UI:

1. Add the key to both `en.json` and `es.json`.
2. Use the key through `react-i18next`.
3. Keep the key structure aligned across both files.
4. Run `pnpm i18n:check`.

The fallback language is Spanish. If a key is missing, fix the locale files rather than leaving an English-only string in the UI.

## Documentation workflow

- Every user-facing document has an English and a Spanish pair with matching headings and links.
- Update both languages in the same pull request.
- Keep commands, paths, and product terminology identical across languages.
- Do not add fake screenshots, mock release badges, or claims that pending features are finished.
- Validate relative links and Markdown structure before opening a pull request.
- Run `pnpm docs:check`.
- Record notable changes in `CHANGELOG.md` and `CHANGELOG.es.md` under `Unreleased`.

## Manual setup outside the repository

The following configuration is intentional user setup and must not be invented in code or docs:

- Production domain for room links and the static share page.
- Cloudflare Worker, Durable Object, and secrets.
- Google Cloud OAuth project, consent screen, and desktop client.
- Optional TURN service and credentials.
- Windows/Linux code-signing certificates, updater signing keys, and release keys.

See [Collaboration](collaboration.md) and [Google Drive](google-drive.md). Use placeholders until real values exist. Never commit credentials, tokens, or private keys.

## Pull request checklist

- The change is focused and does not mix unrelated refactors.
- New user-facing strings exist in both languages.
- Documentation exists in both languages and links resolve.
- Tests are added or updated for behavior changes.
- `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` have been run or their failures are explained.
- `cargo test --workspace --locked`, `cargo clippy`, and `cargo fmt --all -- --check` have been run when Rust code changes.
- Share and Worker changes pass their typecheck and test commands.
- `CHANGELOG.md` and `CHANGELOG.es.md` are updated for notable changes.
- No secrets, personal vault content, OAuth tokens, room keys, or generated build output are included.

See [Contributing](../../CONTRIBUTING.md) for the contribution process and [Testing](testing.md) for the test strategy.
