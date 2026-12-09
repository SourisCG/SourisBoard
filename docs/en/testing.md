# Testing

[README](../../README.md) · **English** · [Español](../es/testing.md)

This page describes the test strategy, the exact commands, expected outcomes, and the current Phase 0 baseline.

## Status

The Rust tests for `souris-core` and the frontend component suite pass. Frontend lint and build configuration are still being stabilized. A CI workflow runs the web and Rust checks on pushes and pull requests, but it may be red until lint and build stabilization is complete.

## Strategy

| Layer                       | Tools                                         | Scope                                            | Status              |
| --------------------------- | --------------------------------------------- | ------------------------------------------------ | ------------------- |
| Frontend unit and component | Vitest, jsdom, Testing Library, jest-dom      | Theme, i18n, component states, screen behavior   | Present and passing |
| Rust unit and integration   | `cargo test`, `tempfile`, `insta`, `proptest` | Vault, registry, atomic writes, serialization    | Present and passing |
| Static checks               | TypeScript, ESLint, Stylelint                 | Types, code style, CSS conventions               | Being stabilized    |
| Documentation checks        | `pnpm i18n:check`, `pnpm docs:check`          | Locale parity, language pairs, relative links    | Present             |
| End-to-end                  | Reserved in `tests/e2e/`                      | Desktop flows and file operations                | Planned             |
| Visual regression           | Reserved in `tests/visual/`                   | Theme and layout stability                       | Planned             |
| Manual desktop              | Windows and Linux                             | Webview, permissions, titlebar, offline behavior | Planned             |

## Commands and expected outcomes

Run all commands from the repository root.

| Command           | Expected outcome                                                         | Current Phase 0 baseline                                                 |
| ----------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `pnpm test`       | The Vitest suite passes and exits with code 0.                           | Passes.                                                                  |
| `cargo test`      | The Rust workspace tests pass and exit with code 0.                      | `souris-core` vault, registry, filesystem, and serialization tests pass. |
| `pnpm lint`       | ESLint and Stylelint pass with no errors.                                | Being stabilized; fix new issues rather than adding them.                |
| `pnpm build`      | TypeScript passes and Vite writes `dist/`.                               | Incomplete until the frontend entry point and integration are wired.     |
| `cargo clippy`    | Clippy completes without warnings.                                       | Passes clean; CI fails on any warning.                                   |
| `pnpm i18n:check` | English and Spanish locale keys match and have non-empty values.         | Passes.                                                                  |
| `pnpm docs:check` | Root document pairs and `docs/` pairs exist, and relative links resolve. | Passes when both languages are complete.                                 |

A red check is not a license to ignore it. Record the first error, confirm whether it is a known Phase 0 gap, and avoid introducing new failures.

## Rust tests

The Rust tests cover the implemented core:

- Creating a vault writes the marker and content directories.
- Vault IDs are UUID v4 values and survive a move.
- Names are trimmed, length-limited, and validated.
- Existing non-empty directories and Git-style checkouts are allowed.
- Existing vaults, files as roots, malformed markers, and unsupported format versions are rejected.
- Moving a vault preserves content, rejects unsafe destinations, and verifies cross-device copies.
- Registry files load, save, sort deterministically, and reject malformed JSON.
- Atomic writes create parent directories, overwrite complete files, preserve bytes, and leave no temporary files.
- Serialization and property tests guard stable output.

Tests use `tempfile` directories and never touch a real user vault.

## Frontend tests

The frontend suite uses Vitest with jsdom and Testing Library. It is intended to cover:

- Theme resolution and persistence.
- Locale key parity and fallback behavior.
- Component states, accessible labels, keyboard behavior, and disabled/loading states.
- Onboarding and workspace screen behavior with synthetic props.
- Tauri boundary errors when running outside the desktop host.

Mock the Tauri API rather than invoking real commands in component tests. Do not depend on network access, real files, or the user's home directory.

## What to test when adding features

### Vault lifecycle

Cover create, open, detect, move, and recovery. Include permission errors, missing paths, non-empty move targets, invalid names, and marker corruption. Verify the registry path and the active vault after each operation.

### File writes and serialization

Verify deterministic bytes, atomic replacement, trailing newlines, and preservation of unrelated files. Test that indexes, caches, and sync state never appear inside the vault.

### Search

Index a temporary vault, rebuild from scratch, delete and re-index, and query Unicode content. Verify that deleting the index does not delete user files.

### Drive sync

Use a fake Drive API and synthetic tokens. Cover selective upload/download, remote deletion, conflict handling, interrupted sync, and token refresh. Never use real credentials in tests.

### Collaboration

Test Yjs document convergence independently of WebRTC. Cover reconnect, duplicate updates, malformed messages, and room-key handling. Manual two-peer tests are needed for actual WebRTC and TURN behavior.

### Editors and canvases

Round-trip serialization for Markdown, Excalidraw scenes, and canvas JSON. Test escaping, large documents, and files created by older versions.

## Test data and privacy

- Use temporary directories and synthetic names.
- Never copy a real vault into the repository or a test fixture.
- Never commit OAuth tokens, room keys, personal notes, or production data.
- Do not make tests depend on a developer's home directory.
- Clean up temporary resources even when a test fails.
- Redact secrets from failure output and screenshots.

## Manual desktop checks

Once the Tauri host is wired, verify:

- Create, open, detect, move, and recover a vault on Windows and Linux.
- Confirm the marker and content directories are created in the expected location.
- Confirm permissions errors produce a useful message.
- Switch between light and dark themes and both languages.
- Minimize, maximize, restore, and close from the custom titlebar.
- Work offline and confirm local features still function.
- Confirm optional network features are inactive until explicitly enabled.

## Troubleshooting

| Symptom                                            | Likely cause                                              | Action                                                                     |
| -------------------------------------------------- | --------------------------------------------------------- | -------------------------------------------------------------------------- |
| `pnpm test` reports no tests                       | Vitest is not finding files matching its include pattern. | Confirm test files end in `.test.ts` or `.test.tsx` and live under `src/`. |
| A component test fails after adding Tauri behavior | The test is invoking the real Tauri boundary.             | Mock the Tauri module or test the pure UI behavior.                        |
| React `act` warnings                               | State updates happen outside Testing Library helpers.     | Use `findBy*`, `waitFor`, or `userEvent` as appropriate.                   |
| `cargo test` cannot find a manifest                | You are not at the repository root.                       | Run it from the directory containing `Cargo.toml`.                         |
| Clippy reports warnings                            | The current code has known warning-level findings.        | Fix them or explain why they are deferred; do not add new ones.            |
| `pnpm docs:check` reports a broken link            | A relative path or file pair is wrong.                    | Fix the link or add the missing language pair.                             |
| `pnpm i18n:check` reports a missing key            | One locale was updated without the other.                 | Add the key to both locale files.                                          |

See [Development](development.md) for conventions and [Getting started](getting-started.md) for setup troubleshooting.
