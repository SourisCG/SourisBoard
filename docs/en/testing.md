# Testing

[README](../../README.md) · **English** · [Español](../es/testing.md)

This page describes the test strategy, the exact commands, expected outcomes, and what is still validated manually.

## Status

The repository has automated tests for the web frontend, the Rust workspace, the Cloudflare Worker protocol, and the desktop/share pages. At the time of the `v1.1.0` release:

- `pnpm test`: 613 frontend tests pass across 55 files.
- `cargo test --workspace --locked`: 510 Rust tests pass.
- `pnpm --dir infra/cloudflare test`: 46 Worker protocol tests pass.
- `pnpm test:e2e`: 14 Playwright tests pass; the live collaboration test is skipped without a relay.
- `pnpm test:a11y`: 10 accessibility tests pass.
- `pnpm test:visual`: 10 visual regression tests pass.
- `pnpm --dir share build` produces the static share page.

Playwright covers the desktop flows in `tests/e2e` and the visual baselines in `tests/visual`. The E2E and accessibility jobs run in pull-request CI; the visual regression workflow runs nightly and can also be dispatched manually. Google Drive and collaboration still rely on unit, HTTP-mock, and in-memory tests in CI; live Google accounts, a deployed Cloudflare domain, and TURN remain manual validation. The release workflow smoke-tests unsigned Linux and Windows artifacts.

## Strategy

| Layer                       | Tools                                                     | Scope                                                                                                                              |
| --------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Frontend unit and component | Vitest, jsdom, Testing Library, jest-dom                  | Theme, i18n, editor wrappers, dialogs, vault and workspace behavior, Drive UI, scene helpers, collaboration settings               |
| Rust unit and integration   | `cargo test`, `tempfile`, `insta`, `proptest`, `wiremock` | Vaults, registry, notes, documents, paths, atomic writes, Markdown, FTS5, OAuth, Drive HTTP, sync decisions, manifests, host logic |
| Worker protocol             | Vitest                                                    | Message parsing, topics, subscriptions, fan-out, rate limits, room IDs                                                             |
| Static checks               | TypeScript, ESLint, Stylelint, rustfmt, Clippy            | Types, code style, CSS conventions, Rust lints                                                                                     |
| Documentation checks        | `pnpm i18n:check`, `pnpm docs:check`                      | Locale parity, language pairs, relative links                                                                                      |
| Build checks                | Vite, Tauri, share Vite build, Worker typecheck           | Production frontend, share page, Worker types                                                                                      |
| End-to-end                  | Playwright, mocked Tauri bridge                           | Onboarding, settings, share page, vault workspace, notes, folders, drawings, canvases, and a11y checks                              |
| Visual regression           | Playwright screenshots                                     | Onboarding, UI Lab, share page, themes, languages, and layout stability                                                            |
| Manual live validation      | Windows, Linux, Google Drive, Cloudflare, TURN            | OAuth consent, real sync, deployed signaling, restrictive networks                                                                 |

## Commands and expected outcomes

Run all commands from the repository root.

| Command                                                          | Expected outcome                                               | Current baseline                                       |
| ---------------------------------------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------ |
| `pnpm test`                                                      | The Vitest suite passes and exits with code 0.                 | Passes; 601 tests in 55 files.                          |
| `pnpm test:watch`                                                | Vitest stays running and reruns affected tests.                | Development command.                                   |
| `pnpm test:coverage`                                             | Vitest writes V8 coverage output.                              | Development command.                                   |
| `pnpm test:e2e`                                                  | Desktop and share Playwright tests pass.                       | Passes; 14 tests, 1 skipped without a relay.           |
| `pnpm test:a11y`                                                 | Axe accessibility tests pass.                                  | Passes; 10 tests.                                      |
| `pnpm test:visual`                                               | Screenshot baselines match.                                    | Passes; 10 tests.                                      |
| `cargo test --workspace --locked`                                | All Rust tests pass and exit with code 0.                      | Passes; 506 tests.                                     |
| `pnpm lint`                                                      | ESLint and Stylelint pass with no errors.                      | Passes.                                                |
| `pnpm typecheck`                                                 | TypeScript passes with no errors.                              | Passes.                                                |
| `pnpm build`                                                     | TypeScript passes and Vite writes `dist/`.                     | Passes.                                                |
| `cargo fmt --all -- --check`                                     | Rust formatting is clean.                                      | Passes in CI.                                          |
| `cargo clippy --workspace --all-targets --locked -- -D warnings` | Clippy completes without warnings.                             | Passes in CI.                                          |
| `pnpm i18n:check`                                                | English and Spanish keys match and values are non-empty.       | Passes.                                                |
| `pnpm docs:check`                                                | Root pairs and `docs/` pairs exist and relative links resolve. | Passes when both languages are complete.               |
| `pnpm --dir share typecheck`                                     | The share page TypeScript passes.                              | Passes.                                                |
| `pnpm --dir share build`                                         | TypeScript passes and Vite writes `share/dist`.                | Passes; large chunk warnings are expected.             |
| `pnpm --dir infra/cloudflare typecheck`                          | Worker TypeScript passes.                                      | Passes.                                                |
| `pnpm --dir infra/cloudflare test`                               | Worker protocol tests pass.                                    | Passes; 46 tests.                                      |

A red check is not a license to ignore it. Record the first error and avoid introducing new failures.

## Rust tests

The Rust workspace covers the implemented backend.

### `souris-core`

- Creating a vault writes the marker and content directories.
- Vault IDs are UUID v4 values and survive a move.
- Names are trimmed, length-limited, and validated.
- Existing non-empty directories and Git-style checkouts are allowed.
- Existing vaults, files as roots, malformed markers, unsupported versions, and symlinked markers are rejected.
- Moving a vault copies content, verifies hashes, rejects unsafe destinations, and preserves the marker ID.
- Registry files load, save, sort deterministically, and reject malformed JSON or invalid IDs.
- Atomic writes create parent directories, overwrite complete files, preserve bytes, and leave no temporary files.
- Notes create safe slugs, support folders, normalize line endings, list deterministically, detect hash conflicts, and move to trash.
- Path traversal, absolute paths, Windows drive paths, trailing dots/spaces, and escaping symlinks are rejected.
- Drawings and canvases validate JSON and extensions, enforce the 64 MiB cap, detect mtime conflicts, list newest first, and delete to trash.
- Markdown parsing covers frontmatter, headings, wiki links, Markdown links, tags, aliases, fenced code, and malformed frontmatter.
- FTS5 indexing covers rebuild, incremental update, deletion, accent-insensitive search, escaped snippets, backlinks, tags, aliases, and graph data.
- Property tests guard stable serialization and path normalization.

### `souris-drive`

- PKCE generation matches the RFC 7636 test vector.
- Authorization URLs include offline access, consent, state, and PKCE S256.
- Loopback redirect validation accepts only `127.0.0.1` or `localhost` with an explicit port and rejects fragments, userinfo, HTTPS, and other hosts.
- Token parsing, refresh merging, expiry skew, and secret redaction are covered.
- Drive HTTP tests use `wiremock` for listing, uploading, updating, downloading, changes, trash, retries, and errors.
- Sync decisions cover local-only, remote-only, identical, one-sided changes, both-sided conflicts, deletions, trashed remote files, and timestamp fallback.
- Conflict names are portable, bounded, sanitized, and unique.
- Manifest and serialization tests use `insta` snapshots.

### `src-tauri`

- Vault, note, drawing, canvas, search, and backlink command helpers are tested with temporary directories.
- Startup restores the last opened vault and rebuilds a missing index.
- A corrupt registry is preserved before the app starts empty.
- Drive settings, token merge, loopback OAuth, selection validation, and in-memory sync flows are covered.
- Drive sync tests confirm that Git, cache, index, and trash paths are never uploaded.

Tests use temporary directories and never touch a real user vault or keychain.

## Frontend tests

The frontend suite uses Vitest with jsdom and Testing Library. It covers:

- Theme resolution and persistence.
- Locale key parity and language behavior.
- Button, input, dialog, tooltip, icon button, and snippet rendering.
- Titlebar and sidebar behavior, including vault menus.
- Onboarding, notes workspace, note list, editor, side panel, create/delete dialogs, and save states.
- Drawing and canvas workspaces.
- Collaboration settings, room parsing, URL construction, and collaboration dialog states.
- Drive API mapping, error keys, selection helpers, byte/date formatting, and Drive workspace UI.
- Canvas and drawing scene parsing and serialization.
- Tauri boundary errors outside the desktop host.

Mock the Tauri API rather than invoking real commands in component tests. Do not depend on network access, real files, the keychain, or the user's home directory.

## Worker tests

`infra/cloudflare/test/protocol.test.ts` tests the pure protocol layer without Miniflare or a live Durable Object:

- Room ID validation and path extraction.
- JSON parsing and close codes for invalid, binary, and oversized messages.
- Topic validation restricts publishing and subscribing to the room's own topic.
- Subscription updates enforce the topic limit.
- Fan-out includes subscribed clients only.
- Publish rate limiting uses a fixed window.
- Room IDs are extracted from signaling paths.

A live deployment still needs a manual check of the Worker route, Durable Object binding, WebSocket upgrade, Pages routing, and custom domain.

## Share page checks

`share` has no unit test suite. CI runs TypeScript and a production build, and uploads `share/dist`. The page's room parser has no Playwright coverage yet; run manual two-browser checks after changes.

## Manual checks still required

- Create, open, switch, move, remove, and close a vault on Windows and Linux.
- Confirm marker and content directories are created in the expected location.
- Confirm permission errors produce useful messages.
- Switch themes and languages.
- Minimize, maximize, restore, and close from the custom titlebar.
- Work offline and confirm local features still work.
- Create and edit notes, drawings, and canvases with autosave and conflict handling.
- Connect a real Google account, grant `drive.file`, upload, download, delete, and resolve each conflict type.
- Deploy the Worker and Pages site to a custom domain; join from desktop and browser; check reconnects and idle cleanup.
- Test restrictive networks with and without TURN.
- Verify large files and the 64 MiB transfer limit.
- Verify that optional network features are inactive until explicitly enabled.

## Test data and privacy

- Use temporary directories and synthetic names.
- Never copy a real vault into the repository or a test fixture.
- Never commit OAuth tokens, room keys, personal notes, production domains, or client secrets.
- Do not make tests depend on a developer's home directory or OS keychain.
- Clean up temporary resources even when a test fails.
- Redact secrets and personal content from failure output and screenshots.

## Troubleshooting

| Symptom                                            | Likely cause                                              | Action                                                                          |
| -------------------------------------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `pnpm test` reports no tests                       | Vitest is not finding files matching its include pattern. | Confirm test files end in `.test.ts` or `.test.tsx` and live under `src/`.      |
| A component test fails after adding Tauri behavior | The test invokes the real Tauri boundary.                 | Mock the Tauri module or test pure UI behavior.                                 |
| React `act` warnings                               | State updates happen outside Testing Library helpers.     | Use `findBy*`, `waitFor`, or `userEvent`.                                       |
| `cargo test` cannot find a manifest                | You are not at the repository root.                       | Run it from the directory containing `Cargo.toml`.                              |
| Clippy reports warnings                            | A new lint or unused code was introduced.                 | Fix the warning; CI treats warnings as errors.                                  |
| Drive tests attempt real HTTP                      | A test is not using the injected client or mock server.   | Use `wiremock` or the in-memory backend.                                        |
| `pnpm docs:check` reports a broken link            | A relative path or file pair is wrong.                    | Fix the link or add the missing language pair.                                  |
| `pnpm i18n:check` reports a missing key            | One locale was updated without the other.                 | Add the key to both locale files.                                               |
| Share build warns about large chunks               | Excalidraw and diagram dependencies are large.            | Expected; see whether code splitting can be improved without changing behavior. |

See [Development](development.md) for conventions and [Getting started](getting-started.md) for setup troubleshooting.
