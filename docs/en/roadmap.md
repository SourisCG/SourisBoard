# Roadmap

[README](../../README.md) · **English** · [Español](../es/roadmap.md)

This roadmap describes the intended order of work. It is not a release promise and contains no dates. Priorities may change as the foundation is validated.

## Status legend

- **Done**: the foundation exists in the repository and is covered by tests or checks where applicable. It is not necessarily shipped to users.
- **In progress**: active work, not complete.
- **Planned**: designed at a high level, not implemented.
- **Deferred**: requires a decision or external setup before implementation.

SourisBoard is currently in **Phase 0**. No stable release exists.

## Phase 0: Foundation (in progress)

### Done

- Product and architecture decisions documented.
- Bilingual English/Spanish documentation set.
- Frontend design foundation: tokens, base components, themes, custom titlebar shell, onboarding and workspace screens.
- English and Spanish UI strings with language detection and Spanish fallback.
- `souris-core` vault and registry primitives: markers, create/open/detect/move, deterministic atomic writes, external registry, tests.
- Repository checks for locale parity and documentation pairs.

### In progress

- Frontend entry point and app shell.
- Tauri 2 host, capabilities, and Rust command bridge.
- Frontend lint and build stabilization.
- CI workflow baseline for web and Rust checks.
- End-to-end vault flow from the UI.

### Exit criteria

- The desktop app launches from source.
- The frontend and Tauri command boundary are connected.
- Create, open, and move a vault work end to end.
- `pnpm build`, `pnpm lint`, `pnpm test`, `cargo test`, and `cargo clippy` are clean for the supported scope.
- Documentation matches the behavior that exists.

## Phase 1: Local vault and notes

Status: **Planned**

- Milkdown-based Markdown editing.
- Note creation, rename, move, and recoverable deletion.
- Asset import and reference handling.
- SQLite FTS5 indexing outside the vault, with rebuild support.
- Favorites, tags, recents, and multi-vault navigation.
- Basic vault recovery and registry repair.
- File watching and external-change handling.
- Keyboard-first navigation and accessibility review.

## Phase 2: Drawings and canvases

Status: **Planned**

- Excalidraw drawing view and `.excalidraw` persistence.
- React Flow canvas view and `.canvas.json` persistence.
- Links between notes, drawings, and canvases.
- Autosave with deterministic atomic writes.
- Thumbnail and preview strategy without introducing proprietary files.

## Phase 3: Google Drive sync

Status: **Planned**

- OAuth PKCE desktop flow with the `drive.file` scope.
- User-selected, bidirectional sync.
- Sync state outside the vault.
- Conflict detection and resolution policy.
- Deletion propagation and recovery.
- Clear privacy controls and audit-friendly logs without content leakage.
- Tests against a fake Drive API and manual tests with a personal test account.

## Phase 4: Live collaboration

Status: **Planned**

- Yjs document synchronization for Excalidraw scenes.
- P2P WebRTC rooms with a room ID and room key.
- Cloudflare Worker/Durable Object signaling on free tiers.
- Static share page on Cloudflare Pages at `https://<domain>/r/<roomId>#<roomKey>`.
- Optional TURN for restrictive networks.
- LAN and manual-code fallbacks.
- Room-key handling, authorization, and security review before public use.

## Phase 5: Release readiness

Status: **Planned**

- Windows and Linux packaging.
- Code signing and a reproducible release process.
- Migration strategy for vault marker, registry, canvas, and index formats.
- Performance and large-vault testing.
- Accessibility and localization review.
- Backup, recovery, and data-loss drills.
- User documentation, release notes, and support process.

## Deferred external setup

The project owner must provide these before the related phases can ship:

- Production domain for sharing.
- Cloudflare account, Pages project, Worker, Durable Object namespace, and secrets.
- Google Cloud project and OAuth desktop client.
- Optional TURN service and credentials.
- Windows and Linux code-signing certificates.
- Decisions on sync conflicts, trash retention, index migrations, and collaboration key handling.

These values must not be hard-coded or committed. Documentation uses placeholders until real setup exists.

## How this roadmap changes

- Update both language versions together.
- Record notable changes in both changelogs under `Unreleased`.
- Do not mark a phase complete until its exit criteria are tested and documented.
- Keep planned work labeled as planned in user-facing pages.
