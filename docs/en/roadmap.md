# Roadmap

[README](../../README.md) · **English** · [Español](../es/roadmap.md)

This roadmap describes the current state and intended next work. It is not a release promise and contains no dates.

## Status legend

- **Implemented:** exists in the repository and has automated coverage where practical. It may still need live validation.
- **In verification:** implemented, but not validated in the target environment or with real accounts.
- **Pending:** designed or expected, not implemented.
- **Deferred:** requires a decision, external account, or release process.

## Implemented

### Foundation and desktop shell

- Tauri 2 host and React/TypeScript app shell.
- Custom titlebar with window controls.
- CSS Modules, design tokens, Radix primitives, and light/dark themes.
- English/Spanish UI with language detection and Spanish fallback.
- Onboarding, notes, drawings, canvases, Drive, and settings screens.

### Vaults

- Vault marker, create/open/detect/move, and external registry.
- Startup restore of the last opened vault.
- Vault switch, move, remove-from-registry, and close in the sidebar.
- Corrupt registry preservation.
- Safe paths, symlink checks, deterministic atomic writes, and verified moves.
- Recoverable deletion into `.trash/`.

### Notes

- Milkdown Crepe Markdown editor.
- Create with optional folder, safe slug filenames, and duplicate suffixes.
- Autosave with hash conflict detection and reload/overwrite choices.
- Markdown list, search, backlinks, and tags.
- SQLite FTS5 index outside the vault, accent-insensitive search, and escaped snippets.
- Frontmatter, wiki links, Markdown links, aliases, and headings.

### Drawings and canvases

- Excalidraw `.excalidraw` drawings with autosave and conflict detection.
- React Flow `.canvas.json` boards with note/drawing cards, connections, selection, and delete.
- Opening linked notes and drawings from a canvas.
- Shared 64 MiB document limit and JSON validation.

### Collaboration

- `@souris/collab` room, presence, Yjs, and `y-webrtc` session package.
- Excalidraw element, file, pointer, selection, and follow synchronization.
- Desktop create/join room UI with room link and `roomId:roomKey` code.
- Static share page with lobby, participants, follow, theme, and language.
- Cloudflare Worker and Durable Object signaling with protocol tests.
- Room key kept in the URL fragment and used as the y-webrtc password.
- Link validation that rejects insecure non-localhost URLs, keys in the query string, and invites for a different host.
- Optional extra ICE servers in the session API.

### Google Drive

- OAuth PKCE loopback flow with `drive.file`.
- OS keychain token storage and refresh.
- Selective two-way sync for notes, drawings, canvases, and assets.
- `SourisBoard` app folder in My Drive.
- Conflict copies and keep-local/keep-remote/keep-both resolution.
- Conservative deletion propagation and local trash.
- Sync guards that abort on an incomplete local scan or a mass remote deletion before changing files.
- Local changes discovered during a download preserved as conflict copies instead of being overwritten.
- Drive workspace with connection, quota, selection, sync progress, and conflicts.

### Packaging and release

- Manual release workflow for unsigned AppImage, deb, and NSIS artifacts.
- Version consistency checks, bundle smoke tests, SHA-256 checksums, and workflow artifact uploads.
- Bundling configured for `appimage`, `deb`, and `nsis`; the workflow never creates a GitHub Release.

### Quality and documentation

- Frontend, Rust, host, Worker, and property tests.
- CI for web, share, Worker, Rust, security audits, and cargo-deny.
- Clean JavaScript and Rust dependency audits for the current tree.
- Security hardening for Drive sync safeguards, collaboration link validation, and Worker abuse limits.
- i18n and documentation parity scripts.
- Bilingual README, user guide, architecture, development, testing, collaboration, Drive, roadmap, contributing, security, and changelog.

## In verification

- Google Drive against a real account: consent, token refresh, selective sync, every conflict case, deletion propagation, and keychain behavior on Windows and Linux.
- Cloudflare Pages, Worker, Durable Object, custom domain, and same-origin `wss://` signaling in a real deployment.
- TURN behavior on restrictive networks. The API accepts ICE servers, but the desktop UI has no TURN settings.
- Manual desktop testing on Windows and Linux.
- The manual release workflow on GitHub-hosted Linux and Windows runners and the resulting unsigned artifacts.
- Large-vault performance and the 64 MiB per-file transfer limit.
- Accessibility and localization review of the full desktop and share flows.

## Pending

### Local workflow

- Note rename and move.
- File watching for external edits, with index updates.
- Completed Favorites and Tags collection screens.
- Asset import and reference management UI.
- Graph view over notes and links.
- Excalidraw drawings embedded inside notes.
- Expanded trash browsing and restore.
- More keyboard navigation and accessibility polish.

### Release and validation

- Code signing and notarization or platform-equivalent signing.
- Updater and release channels.
- Reproducible release artifacts and a public release.
- Playwright end-to-end tests for desktop flows.
- Visual regression tests for themes and layouts.
- Backup, recovery, and data-loss drills.
- Migration strategy for vault marker, registry, canvas, and index formats.

### Collaboration

- Full security review of room keys, authorization, and abuse controls.
- TURN settings and deployment documentation with scoped, rotatable credentials.
- LAN or offline fallbacks if they are still desired.
- Explicit room lifetime and revocation behavior. The share page's "End and remove link" only clears the link in that tab.

## Deferred external setup

The project owner or user must provide:

- A production domain for the share page and signaling.
- A Cloudflare account, Pages project, Worker, Durable Object namespace, and secrets.
- A Google Cloud project, OAuth consent screen, and Desktop app OAuth client.
- Optional TURN service and credentials.
- Windows/Linux code-signing certificates, updater signing keys, and release keys.
- A decision and process for publishing a public release.

These values must not be hard-coded or committed. Documentation uses placeholders until real setup exists.

## How this roadmap changes

- Update both language versions together.
- Record notable changes in both changelogs under `Unreleased`.
- Do not mark an item implemented until the behavior exists and is tested or manually verified in the relevant environment.
- Keep pending and verification work labeled clearly in user-facing pages.
