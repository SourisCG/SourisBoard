# Contributing to SourisBoard

[README](README.md) · **English** · [Español](CONTRIBUTING.es.md)

Thanks for your interest in SourisBoard. The project is in Phase 0, so the most valuable contributions are focused fixes, tests, documentation, and small improvements that respect the architecture.

## Before you start

- Read the [Architecture](docs/en/architecture.md) and [Development](docs/en/development.md) pages.
- SourisBoard is not ready for production use. Do not present planned features as finished.
- For large changes, open an issue first so the approach can be agreed before implementation.
- Be respectful and constructive in discussions and reviews.

## Ways to contribute

- Fix bugs in the existing frontend foundation or `souris-core`.
- Add or improve tests for existing behavior.
- Improve English and Spanish documentation.
- Report reproducible bugs with environment details.
- Report security issues privately, following [SECURITY.md](SECURITY.md).

## Setup

Prerequisites: Node.js 20 or newer, pnpm, and Rust stable. Tauri 2 system dependencies are required once the desktop host is wired.

```bash
git clone https://github.com/SourisCG/SourisBoard.git
cd SourisBoard
pnpm install
pnpm dev
```

The frontend is still being wired to Tauri, so the full app may not launch yet. See [Getting started](docs/en/getting-started.md) if a command fails.

## Project conventions

### Frontend

- React function components and strict TypeScript.
- Pure CSS Modules and design tokens. Do not add a CSS framework.
- Radix primitives for accessible overlays; label icon-only controls.
- No hard-coded user-facing strings. Add keys to both locale files.
- Keep light and dark themes working.
- Do not add Milkdown, Excalidraw, or React Flow piecemeal without an agreed integration path.

### Rust

- Keep `souris-core` free of unsafe code.
- Use atomic writes for files and deterministic serialization.
- Keep app state outside the vault.
- Add tests using temporary directories, never real user data.
- Add new crates to the Cargo workspace explicitly.

### Documentation

- Keep English and Spanish documents in matching pairs with equivalent headings and links.
- Update both languages in the same pull request.
- Use placeholders for deferred domain, Cloudflare, OAuth, TURN, and signing values.
- Do not add fake screenshots or badges that imply a release.

## Testing and checks

Run from the repository root:

```bash
pnpm lint
pnpm test
pnpm build
cargo test
cargo clippy
pnpm i18n:check
pnpm docs:check
```

Phase 0 baseline: Rust tests for `souris-core` pass and Clippy is clean; the frontend test suite passes. Frontend lint and build are still being stabilized. Do not add new failures. Explain any known failure in the pull request.

Add tests for new behavior. If a change cannot be tested yet, explain why and what manual verification was performed. See [Testing](docs/en/testing.md).

## Commits and pull requests

- Keep each pull request focused on one change.
- Write clear commit messages that explain the why, not only the what.
- Describe the behavior change, tests run, and known limitations.
- Update documentation and changelogs for notable changes.
- Never include secrets, personal vault content, OAuth tokens, room keys, or signing credentials.
- Do not commit build output, coverage, or generated platform files.

## Security

Do not open a public issue for a vulnerability. Follow the private reporting guidance in [SECURITY.md](SECURITY.md). For non-sensitive hardening suggestions, a normal issue is fine.

## License

SourisBoard is licensed under GPL-3.0. Contributions are accepted under the same license. See [LICENSE](LICENSE).
