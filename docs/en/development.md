# Development

[README](../../README.md) · **English** · [Español](../es/development.md)

This page describes how to work on the SourisBoard repository. It covers the current Phase 0 baseline, conventions, and the checks expected before a pull request.

## Status

Phase 0 is in progress. The repository contains:

- A React and TypeScript design foundation with CSS Modules, Radix primitives, bilingual strings, themes, and screen shells.
- A tested `souris-core` crate with vault and registry primitives.
- Bilingual documentation and repository checks for i18n and documentation parity.

It does not yet contain a working Tauri host, a frontend entry point, the note/drawing/canvas editors, the SQLite index, Drive sync, or collaboration. Do not present planned features as available.

## Prerequisites

- Node.js 20 or newer.
- pnpm.
- Rust stable for the `souris-core` workspace.
- Tauri 2 system dependencies when the desktop host is wired.

No environment variables are required for frontend work today. Secrets for OAuth, Cloudflare, TURN, or code signing must never be committed.

## Setup

```bash
pnpm install
pnpm dev
```

`pnpm install` installs frontend dependencies. `pnpm dev` starts Vite on port 1420.

The frontend entry point and Tauri integration are still being wired, so the full app may not render yet.

## Repository map

| Path                          | Work that belongs here                                      |
| ----------------------------- | ----------------------------------------------------------- |
| `src/components/`             | Shared UI primitives and their CSS Modules                  |
| `src/pages/`                  | Onboarding, workspace, and UI lab screens                   |
| `src/lib/`                    | Tauri boundary, window controls, theme, and small utilities |
| `src/i18n/`                   | i18next setup and English/Spanish locale files              |
| `src/styles/`                 | Design tokens and global styles                             |
| `src/test/`                   | Vitest setup                                                |
| `src-tauri/`                  | Tauri host, capabilities, and Rust command handlers         |
| `crates/souris-core/`         | Vault lifecycle, registry, atomic filesystem helpers        |
| `crates/souris-drive/`        | Drive sync, once implemented                                |
| `crates/souris-collab/`       | Live collaboration, once implemented                        |
| `share/`                      | Static share page, once implemented                         |
| `infra/cloudflare/`           | Worker and Durable Object signaling, once implemented       |
| `tests/e2e/`, `tests/visual/` | End-to-end and visual test suites, once implemented         |
| `scripts/`                    | Repository checks for i18n and documentation                |

See [Architecture](architecture.md) for the data model and component responsibilities.

## Frontend conventions

- Use React function components and TypeScript. The compiler is strict; avoid `any`.
- Use the `@/` alias for imports from `src/`.
- Use pure CSS Modules. Do not add a CSS framework. Reuse the tokens in `src/styles/tokens.css` instead of hard-coding colors, spacing, or typography.
- Use camelCase class names; Stylelint enforces this convention.
- Use Radix primitives for dialogs, tooltips, menus, and other accessible overlays. Every icon-only control needs an accessible label.
- Keep user-facing text in `src/i18n/locales/en.json` and `src/i18n/locales/es.json`. Do not hard-code visible strings in components.
- Preserve the bilingual product rules: auto-detect the system language and fall back to Spanish.
- Keep light and dark themes working. Theme preference is stored locally.
- Use Poppins for display text, Inter for UI text, and the existing mono stack for code.
- Keep the custom titlebar compatible with Tauri window controls and with browser development.

Milkdown, Excalidraw, and React Flow are planned integrations. Do not add them piecemeal without an agreed integration path.

## Rust conventions

- `souris-core` forbids unsafe code.
- Keep filesystem writes atomic through `fsutil::atomic_write`.
- Serialize registry and marker JSON deterministically, with a trailing newline.
- Expose stable machine-readable error codes at the Tauri boundary.
- Use temporary directories in tests. Tests must never touch a real user vault.
- Keep app state outside the vault: registry, index, sync checkpoints, and credentials do not belong in user content.
- The Cargo workspace currently includes only `souris-core`. Add new crates to the workspace explicitly.
- The Tauri host is not wired. The frontend command contract in `src/lib/tauri.ts` is the intended boundary, but matching handlers still need to be implemented.

## Data safety rules

- Never write user files directly from the webview.
- Use atomic replacement for complete documents; do not leave partial writes.
- Keep serialized output deterministic so Git diffs reflect real changes.
- Use UTF-8 and LF line endings for text files.
- Do not write indexes, caches, sync state, logs, or credentials inside a vault.
- Recoverable deletion belongs in `.trash/`, not an immediate permanent delete.
- Treat existing non-empty directories carefully: vault creation may add files to an existing Git checkout, but must not overwrite user content.
- When moving a vault, preserve the marker and its ID.

## Commands

| Command           | Purpose                                            | Current baseline                              |
| ----------------- | -------------------------------------------------- | --------------------------------------------- |
| `pnpm install`    | Install frontend dependencies from the lockfile.   | Passes.                                       |
| `pnpm dev`        | Start Vite on port 1420.                           | Starts Vite; the full app shell is not wired. |
| `pnpm build`      | Type-check and create a production frontend build. | Incomplete during Phase 0.                    |
| `pnpm lint`       | Run ESLint and Stylelint.                          | Being stabilized.                             |
| `pnpm test`       | Run the Vitest suite once.                         | Passes.                                       |
| `cargo test`      | Run the Rust workspace tests.                      | `souris-core` tests pass.                     |
| `cargo clippy`    | Lint the Rust workspace.                           | Passes clean; CI enforces no warnings.        |
| `pnpm i18n:check` | Verify English/Spanish locale key parity.          | Passes.                                       |
| `pnpm docs:check` | Verify documentation pairs and relative links.     | Passes when both languages are complete.      |

Run commands from the repository root. If a command is red, report the first error rather than masking it. Do not add new failures.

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
- Do not add fake screenshots, mock release badges, or claims that planned features are finished.
- Validate relative links and Markdown structure before opening a pull request.
- Run `pnpm docs:check`.
- Record notable changes in `CHANGELOG.md` and `CHANGELOG.es.md` under `Unreleased`.

## Deferred setup

The following configuration is deliberate future work and must not be invented in code or docs:

- Production domain for room links and the static share page.
- Cloudflare Pages, Worker, Durable Object, and secrets.
- Google Cloud OAuth project and desktop client for PKCE with `drive.file`.
- Optional TURN service and credentials.
- Windows/Linux code signing and release pipeline.

Use placeholders in documentation until real values exist. Never commit credentials, tokens, or private keys.

## Pull request checklist

- The change is focused and does not mix unrelated refactors.
- New user-facing strings exist in both languages.
- Documentation exists in both languages and links resolve.
- Tests are added or updated for behavior changes.
- `pnpm lint`, `pnpm test`, and `pnpm build` have been run or their failures are explained.
- `cargo test` and `cargo clippy` have been run when Rust code changes.
- `CHANGELOG.md` and `CHANGELOG.es.md` are updated for notable changes.
- No secrets, personal vault content, or generated build output are included.

See [Contributing](../../CONTRIBUTING.md) for the contribution process and [Testing](testing.md) for the test strategy.
