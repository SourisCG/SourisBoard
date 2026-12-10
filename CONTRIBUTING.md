# Contributing to SourisBoard

[README](README.md) · **English** · [Español](CONTRIBUTING.es.md)

Thanks for your interest in SourisBoard. The project is in early development. The most valuable contributions are focused fixes, tests, documentation, and small improvements that respect the architecture.

## Before you start

- Read [Architecture](docs/en/architecture.md), [Development](docs/en/development.md), and [Testing](docs/en/testing.md).
- Read the [User guide](docs/en/user-guide.md) for current behavior.
- SourisBoard is not ready for production use. Do not present pending features as finished.
- For large changes, open an issue first so the approach can be agreed before implementation.
- Be respectful and constructive in discussions and reviews.

## Ways to contribute

- Fix bugs in the desktop app, `souris-core`, `souris-drive`, the share page, or the Worker.
- Add or improve tests for existing behavior.
- Improve English and Spanish documentation.
- Report reproducible bugs with environment details.
- Report security issues privately, following [SECURITY.md](SECURITY.md).

## Setup

Prerequisites: Node.js 20 or newer, pnpm, Rust stable, and the Tauri 2 system dependencies. On Linux, the CI installs WebKitGTK, GTK, libsoup, and build tools.

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm tauri dev
```

`pnpm dev` starts only the browser development server. Use `pnpm tauri dev` for vault, note, drawing, canvas, Drive, and collaboration features. See [Getting started](docs/en/getting-started.md) if a command fails.

## Project conventions

### Frontend

- React function components and strict TypeScript.
- Pure CSS Modules and design tokens. Do not add a CSS framework.
- Radix primitives for accessible overlays; label icon-only controls.
- No hard-coded user-facing strings. Add keys to both locale files.
- Keep light and dark themes working.
- Keep autosave and conflict detection intact for notes, drawings, and canvases.
- Lazy-load heavy editors where practical.
- The share page is a separate app and must not gain vault, Drive, account, or analytics access.

### Rust

- Keep `souris-core` and `souris-drive` free of unsafe code.
- Use atomic writes for files and deterministic serialization.
- Validate vault-relative paths and reject escapes and escaping symlinks.
- Keep app state outside the vault.
- Add tests using temporary directories, never real user data or the OS keychain.
- Add new crates to the Cargo workspace explicitly.
- Keep Drive transfers limited and manual; do not add hidden background sync.

### Documentation

- Keep English and Spanish documents in matching pairs with equivalent headings and links.
- Update both languages in the same pull request.
- Use placeholders for deferred domain, Cloudflare, OAuth, TURN, and signing values.
- Do not add fake screenshots or badges that imply a release.
- Run `pnpm docs:check`.

## Testing and checks

Run from the repository root:

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
cargo test --workspace --locked
cargo clippy --workspace --all-targets --locked -- -D warnings
cargo fmt --all -- --check
pnpm i18n:check
pnpm docs:check
```

For share or Worker changes:

```bash
pnpm --dir share typecheck
pnpm --dir share build
pnpm --dir infra/cloudflare typecheck
pnpm --dir infra/cloudflare test
```

Current baseline: frontend, Rust, and Worker tests pass; lint, typecheck, and builds pass. Do not add new failures. Explain any known failure in the pull request.

Add tests for new behavior. If a change cannot be tested yet, explain why and what manual verification was performed. See [Testing](docs/en/testing.md).

## Commits and pull requests

- Keep each pull request focused on one change.
- Write clear commit messages that explain the why, not only the what.
- Describe the behavior change, tests run, and known limitations.
- Update documentation and changelogs for notable changes.
- Never include secrets, personal vault content, OAuth tokens, room keys, or signing credentials.
- Do not commit build output, coverage, or generated platform files.

## Manual setup

Google Drive and collaboration require external accounts. Document setup with placeholders and link to [Google Drive](docs/en/google-drive.md) and [Collaboration](docs/en/collaboration.md). Do not commit client IDs, domains, TURN credentials, or signing material.

## Security

Do not open a public issue for a vulnerability. Follow the private reporting guidance in [SECURITY.md](SECURITY.md). For non-sensitive hardening suggestions, a normal issue is fine.

## License

SourisBoard is licensed under GPL-3.0. Contributions are accepted under the same license. See [LICENSE](LICENSE).
