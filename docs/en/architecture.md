# Architecture

[README](../../README.md) · **English** · [Español](../es/architecture.md)

This page describes how SourisBoard is built today and which parts are still being validated. It is not a release specification.

## Purpose

SourisBoard is a local-first desktop app for notes, drawings, and canvases. A vault is a plain folder that can be copied, moved, backed up, or committed to Git. Google Drive backup and peer-to-peer collaboration are optional and never required for local work.

## Current status

| Area                                                       | Status                                          |
| ---------------------------------------------------------- | ----------------------------------------------- |
| Tauri 2 host and React app shell                           | Implemented                                     |
| Vault lifecycle and registry                               | Implemented and tested                          |
| Notes, drawings, and canvases                              | Implemented and tested                          |
| SQLite FTS5 search, backlinks, and tags                    | Implemented and tested                          |
| Google Drive OAuth, selective sync, and conflict copies    | Implemented; live validation pending            |
| Yjs collaboration, encrypted relay, share page, and Worker | Implemented; live deployment validation pending |
| Unsigned AppImage/deb/NSIS and manual release workflow     | Implemented; signing and updater pending        |
| Playwright end-to-end and visual tests                     | Not implemented                                 |
| Graph view and Excalidraw inside notes                     | Graph view implemented; drawings in notes pending |

## System overview

```text
┌──────────────────────────────────────────────────────────────┐
│ Tauri webview                                                │
│ React + TypeScript + CSS Modules + Radix                     │
│ Notes (Milkdown Crepe), Drawings (Excalidraw),               │
│ Canvases (React Flow), Drive workspace, Settings             │
└──────────────────────────┬───────────────────────────────────┘
                           │ Tauri commands and events
┌──────────────────────────▼───────────────────────────────────┐
│ Rust backend                                                 │
│ souris-core   vaults, notes, documents, markdown, FTS5       │
│ souris-drive  OAuth PKCE, Drive API client, sync model       │
│ src-tauri     command handlers, keychain, loopback, sync     │
└──────────────┬──────────────────────────┬────────────────────┘
               │                          │
       Vault folder                App config/data dirs
       portable user files         registry, index, Drive state

Collaboration:
  desktop app ─┐
               ├─ encrypted Yjs relay ── WebSocket
  share page ──┘             │
                             └─ wss://<domain>/sync/<roomId>
                                  Cloudflare Worker/Durable Object
```

The webview owns presentation and UI state. The Rust backend owns filesystem access, persistence, OAuth, sync, and credential storage. The frontend does not write vault files directly.

## Components

### Frontend (`src/`)

- React 18 and TypeScript with strict compiler settings.
- Pure CSS Modules plus design tokens; no CSS framework.
- Radix UI primitives for dialogs, dropdown menus, and tooltips.
- `src/shared/lib/tauri.ts` wraps the Tauri command boundary and throws `not_tauri` outside the desktop host.
- `src/features/notes/notes.ts`, `src/shared/documents/documents.ts`, and `src/features/drive/drive.ts` expose typed command clients and error mapping.
- `src/features/graph/graph.ts`, `src/features/notes/drawingReferences.ts`, `src/features/canvas/canvasScene.ts`, and `src/features/drawings/drawingScene.ts` call Rust for graph layout, Markdown reference parsing, and scene parse/serialize/merge when running in Tauri, and fall back to their TypeScript implementations outside the desktop host.
- `src/features/drawings/collabSettings.ts` hydrates collaboration settings from `get_app_settings` and persists them through `save_app_settings` in Tauri; browser local storage remains the source of truth outside Tauri.
- `src/i18n` provides English and Spanish strings, detects the system language, and falls back to Spanish for missing keys.
- `src/app` owns the application shell; `src/features` groups domain modules for notes, drawings, canvas, graph, Drive, collections, and onboarding; `src/shared` holds reusable UI, layout, document, hook, and infrastructure code.
- Milkdown Crepe is loaded lazily for notes. Excalidraw is loaded lazily for drawings. React Flow renders canvases.
- The custom titlebar calls Tauri window controls and falls back safely in a browser.

State that belongs to the UI, such as theme, language, collaboration identity, and the collaboration server, is stored in browser local storage. Vault content remains in the vault.

The frontend uses a feature-based layout:

```text
src/
  app/                        application shell (App.tsx, styles, tests)
  features/
    notes/                    note workspace, editor, panels, dialogs, notes API
    drawings/                 drawing workspace and editor, collaboration, scene helpers
    canvas/                   canvas workspace, nodes, scene helpers
    graph/                    graph workspace and graph API
    drive/                    Drive workspace, cards, Drive API
    collections/              favorites and tags collections
    onboarding/               onboarding flow and UI lab
  shared/
    ui/                       Button, IconButton, Input, Dialog, Tooltip, SnippetText
    layout/                   TitleBar, Sidebar, CommandPalette, SettingsDialog, CloseGuardDialog
    documents/                document list, save status, dialogs, documents API
    hooks/                    useCloseGuard, useMediaQuery
    lib/                      tauri, theme, window, cx
  i18n/                       translation resources
  styles/                     design tokens and global CSS
  test/                       Vitest setup
  main.tsx                    application entry point
```

### Tauri host (`src-tauri/`)

The host is implemented in `src-tauri/src/lib.rs` and `src-tauri/src/drive/`. It resolves the vault registry and index from the app configuration directory and Drive manifests from the app data directory. It also owns OS keychain access, the OAuth loopback listener, the system browser opener, and Drive sync execution. New command handlers delegate graph layout to `crates/souris-core/src/graph.rs` and collaboration settings to `crates/souris-core/src/settings.rs`, which owns the atomic `settings.json` store.

The frontend command contract is:

| Group        | Commands                                                                                                                                                                                                          |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Vaults       | `get_default_vault_path`, `list_vaults`, `create_vault`, `open_vault`, `remove_vault`, `move_vault`, `get_active_vault`                                                                                           |
| Notes        | `list_notes`, `create_note`, `read_note`, `save_note`, `delete_note`                                                                                                                                              |
| Drawings     | `list_drawings`, `create_drawing`, `read_drawing`, `save_drawing`, `delete_drawing`                                                                                                                               |
| Canvases     | `list_canvases`, `create_canvas`, `read_canvas`, `save_canvas`, `delete_canvas`                                                                                                                                   |
| Index        | `search_notes`, `get_backlinks`, `get_tags`                                                                                                                                                                       |
| Graph        | `get_graph`, `get_graph_layout`                                                                                                                                                                                   |
| Scenes       | `parse_drawing_references`, `append_drawing_reference`, `parse_canvas_scene`, `serialize_canvas_scene`, `parse_drawing_scene`, `merge_drawing_scene_extras`                                                       |
| Settings     | `get_app_settings`, `save_app_settings`                                                                                                                                                                           |
| Google Drive | `drive_get_settings`, `drive_set_client_id`, `drive_connect`, `drive_disconnect`, `drive_status`, `drive_get_selection`, `drive_set_selection`, `drive_sync_now`, `drive_get_conflicts`, `drive_resolve_conflict` |

Drive commands emit `drive://progress`, `drive://conflict`, `drive://done`, and `drive://error` events. Errors cross the boundary as stable machine-readable codes such as `content_conflict`, `vault_not_found`, and `missing_client_id`.

Tauri capabilities are limited to the main window, dialog open, and the window actions used by the custom titlebar. The content security policy allows local assets, IPC, and `wss:` connections; the development policy also allows local Vite/WebSocket traffic.

### Rust crates

| Crate          | Responsibility                                                                                                                   | Status      |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| `souris-core`  | Vault markers and lifecycle, registry, notes, drawings/canvases, Markdown parsing, path safety, atomic writes, SQLite FTS5 index, graph layout (`graph.rs`), collaboration settings (`settings.rs`) | Implemented |
| `souris-drive` | OAuth PKCE helpers, Drive v3 client, manifest, pure three-way sync decisions, conflict naming, tombstones                        | Implemented |
| `src-tauri`    | Tauri commands for vaults, documents, graph, scenes, settings, keychain token store, loopback OAuth, and Drive sync orchestration | Implemented |

The Cargo workspace contains `crates/souris-core`, `crates/souris-drive`, and `src-tauri`. `souris-core` and `souris-drive` forbid unsafe code.

### Collaboration package, share page, and infrastructure

- `packages/collab/` is the `@souris/collab` TypeScript package. It creates room IDs and keys, builds and parses room URLs, creates Yjs documents, runs the encrypted `RelayProvider`, and binds Excalidraw elements, files, presence, pointers, and follow mode.
- `share/` is a static React/Vite page deployed to Cloudflare Workers. It validates `/r/<roomId>#<roomKey>`, asks for a display name, and joins the same Yjs room without installing the desktop app.
- `infra/cloudflare/` is a Worker plus the `SyncRoom` Durable Object. It terminates the encrypted relay on `/sync/:roomId`, hashes room IDs with SHA-256 for `idFromName`, enforces room and rate limits, and clears idle room storage with alarms. The legacy `SignalRoom` Durable Object and `/signal/:roomId` route remain for the older signaling path.
- Room links have the form `https://<domain>/r/<roomId>#<roomKey>`. The relay connects to `wss://<domain>/sync/<roomId>` on the same hostname. The key stays in the URL fragment and is never sent to Pages or the Worker.
- Relay frames are AES-GCM 256 ciphertext. The room key is stretched with PBKDF2-SHA256 (100,000 iterations) and a room-specific salt, so the Worker only ever relays opaque encrypted frames.
- Cloudflare resources and the production domain are not configured in the repository. See [Collaboration](collaboration.md).

## Repository layout

| Path                            | Purpose                                                                     |
| ------------------------------- | --------------------------------------------------------------------------- |
| `src/`                          | App shell, feature modules, shared UI/lib, i18n, and styles                 |
| `src-tauri/`                    | Tauri host, capabilities, Rust commands, Drive manager and OAuth            |
| `crates/souris-core/`           | Vault, registry, notes, documents, Markdown, FTS5 index, filesystem helpers |
| `crates/souris-drive/`          | OAuth, Drive client, sync model, manifest                                   |
| `packages/collab/`              | Room, presence, session, and Excalidraw collaboration bindings              |
| `share/`                        | Static collaboration share page                                             |
| `infra/cloudflare/`             | Signaling Worker and Durable Object                                         |
| `tests/unit/`, `tests/e2e/`     | Unit tests (`Vitest`), setup, and end-to-end/accessibility tests (`Playwright`) |
| `scripts/`                      | `check-i18n.mjs` and `check-docs.mjs`                                       |
| `docs/en/`, `docs/es/`          | Bilingual documentation                                                     |
| `.github/workflows/ci.yml`      | Web, share, Worker, Rust, and security jobs                                 |
| `.github/workflows/release.yml` | Manual unsigned desktop packaging and GitHub Release publishing           |
| `deny.toml`                     | Cargo dependency policy used by CI                                          |

## Data model

### Vault marker

Every vault contains `.sourisboard/vault.json`.

| Field           | Type   | Notes                                         |
| --------------- | ------ | --------------------------------------------- |
| `id`            | string | UUID v4, created once                         |
| `name`          | string | Display name, trimmed, at most 120 characters |
| `formatVersion` | number | Currently `1`                                 |

Validation rejects invalid IDs, unsupported format versions, malformed JSON, path separators, NUL bytes, and leading/trailing whitespace in the name. The marker is written atomically with a trailing newline. Marker and content directories cannot be symlinks that escape the vault.

### Vault contents

```text
my-vault/
  .sourisboard/vault.json
  notes/*.md
  drawings/*.excalidraw
  canvases/*.canvas.json
  assets/
  .trash/
```

- Notes are UTF-8 Markdown normalized to LF, with an optional YAML frontmatter block.
- Drawings are JSON Excalidraw scenes.
- Canvases are JSON objects with `nodes` and `edges`.
- Assets are referenced media and are not indexed.
- `.trash/<timestamp>/...` holds deleted notes, drawings, and canvases. The directory is created lazily by the first deletion.

Creating a vault creates `.sourisboard/`, `notes/`, `drawings/`, `canvases/`, and `assets/`. `.trash/` is not created until needed.

### Notes

- New notes are placed in `notes/` or an optional vault-relative folder and start with `# Title`.
- Titles become slugs: NFKC-normalized, lowercased, Windows-safe, limited to 120 characters, and deduplicated with `-2`, `-3`, and so on.
- Reads and writes reject absolute paths, `..`, NUL bytes, alternate data stream colons, trailing dots/spaces, non-`.md` note paths, and symlinks that resolve outside the vault.
- Saves normalize BOM and CRLF/CR to LF. The returned hash is BLAKE3 over normalized text.
- Save conflicts use the expected content hash. A mismatch returns `content_conflict` and writes nothing.
- Deletion moves the note to `.trash/<timestamp>/<original-path>`.
- The note list includes Markdown files anywhere in the vault except hidden directories and symlinks, sorted by path.

Parsed note data includes title, body, frontmatter, links (`[[wiki]]`, Markdown note links, and asset links), tags (`#tag` and frontmatter `tags`), aliases, and headings. Fenced and inline code is ignored.

### Drawings and canvases

- `FileDocumentService` handles both formats with a shared safe-path and atomic-write implementation.
- Drawings use `drawings/` and `.excalidraw`; canvases use `canvases/` and `.canvas.json`.
- New drawings contain `{"type":"excalidraw","version":2,"source":"sourisboard","elements":[],"appState":{},"files":{}}`.
- New canvases contain `{"nodes":[],"edges":[]}`.
- Content must be valid JSON and at most 64 MiB.
- Save conflicts use the expected modification time.
- Deletion moves the file into `.trash/`.

### Vault registry

The registry lives outside the vault in the app configuration directory, in `vaults.json`.

- Schema version `1`.
- Records contain `id`, `name`, `path`, `createdAt`, and `lastOpenedAt`.
- Timestamps are RFC 3339 with milliseconds in UTC.
- Records are sorted by most recently opened, then name, then ID.
- Missing registries are treated as empty.
- Writes are atomic and deterministic.
- A corrupt registry is preserved as `vaults.json.corrupt-<timestamp>` before the app starts with an empty registry.
- The most recently opened vault is restored at startup if it still opens and its index initializes.

### Search index

The SQLite FTS5 index lives outside the vault at `indexes/<blake3(vault-id)>.sqlite3` in the app configuration directory. The vault ID is hashed before being used as a filename.

- Schema version `1`.
- Tables: `notes`, `links`, `tags`, `aliases`, `headings`, and the external-content `notes_fts` table.
- The tokenizer is `unicode61 remove_diacritics 2`, so search is case- and accent-insensitive.
- Snippets are HTML-escaped and only SourisBoard-added `<mark>` tags are rendered.
- The index is rebuilt when it is missing, empty, or contains no notes.
- Note operations update the index incrementally.
- External file changes are not watched, so an externally edited note may not be searchable until a rebuild. File watching is pending.
- On Unix, the index directory is created with `0700` and the database file with `0600` permissions where possible.
- The index is rebuildable state. Deleting it does not delete user files.

### Drive state

- `drive.json` in the app configuration directory stores the OAuth client ID, account email, root folder ID, quota, last sync time, selection, and unresolved conflicts.
- `drive/<safe-vault-id>.sqlite3` in the app data directory stores the manifest, base states, and tombstones for one vault.
- OAuth tokens are stored in the OS keychain under the `sourisboard-drive` service, not in either file.
- Sync compares MD5 hashes and modification times. It never writes Drive state inside the vault.

### Collaboration settings

`crates/souris-core/src/settings.rs` stores the collaboration server URL and local identity in `settings.json` in the app configuration directory.

- Keys are camelCase: `collabBaseUrl` and `collabIdentity`.
- `collabIdentity` contains a stable `id`, a display `name` capped at 40 characters, and a hex `color`.
- Fresh settings seed a guest identity and a `null` server URL.
- Writes are atomic. A corrupt file is preserved as `settings.json.corrupt-<timestamp>` and replaced with recovered defaults.
- The Tauri layer exposes the file as `get_app_settings` / `save_app_settings` with `baseUrl` and `identity` fields; the webview mirrors the same values into local storage.

## Write and recovery model

`souris-core` writes files through a shared atomic helper:

1. Create a temporary file in the destination directory.
2. Write the complete payload.
3. Flush and sync the file.
4. Rename it over the destination.
5. On Unix, sync the parent directory on a best-effort basis.

This prevents partially written markers, notes, documents, and registry files. Registry and marker JSON are serialized deterministically with a trailing newline.

Vault creation allows an existing non-empty directory, which makes it possible to turn a Git checkout into a vault. An existing marker is rejected. Moving a vault copies content into a private temporary directory, verifies file types and BLAKE3 hashes, syncs it, renames it into place, reopens and validates the destination, and only then removes the source. The marker and ID are never rewritten.

## Key flows

### Create, open, and restore a vault

The UI picks a path, validates the name, creates the marker and content directories, registers the vault, and opens the note, drawing, canvas, and index services. Opening an existing folder validates the marker and format version. Startup restores the most recently opened registry record.

### Move, remove, and close a vault

Move validates the destination, copies and verifies the vault, updates the registry path, and activates the new location. Remove deletes only the registry entry and deactivates the vault if it is active. Close deactivates the app state without deleting the registry entry.

### Notes

The frontend lists notes, reads a note and its hash, autosaves with the expected hash, and refreshes search metadata. Creating, saving, and deleting update the index. Search returns ranked hits with escaped snippets. Backlinks resolve wiki links, Markdown links, titles, aliases, and file stems.

### Drawings and canvases

The frontend lists documents, reads JSON, and autosaves with the expected modification time. Drawings open in Excalidraw; canvases open in React Flow. Canvas nodes store a `type`, `position`, and `data` with a title and vault-relative path. Opening a linked document flushes the canvas first.

### Google Drive

The user saves an OAuth client ID, connects through a loopback PKCE flow, and grants `drive.file`. The host stores tokens in the keychain, finds or creates the `SourisBoard` folder in My Drive, lists the remote tree, computes decisions from local, remote, and base state, and applies uploads, downloads, deletions, and conflict copies. The manifest is updated after the run. Sync is manual and transfers at most 64 MiB per file in memory.

### Live collaboration

The desktop app or share page creates a Yjs document and an encrypted `RelayProvider` session. The room key is stretched with PBKDF2-SHA256 into an AES-GCM key, and every relay frame is encrypted before it leaves the client. The relay connects to the Worker route `wss://<host>/sync/<roomId>` on the same hostname as the share page, so peers synchronize Excalidraw elements, files, and awareness data through the Worker without exposing plaintext. The share page has no vault or Drive access. The Worker stores only room metadata for idle cleanup and cannot decrypt the payloads because it never receives the room key.

## Security boundaries

- The webview never writes vault files directly; all file operations cross Tauri commands.
- Rust validates vault-relative paths, rejects escapes and escaping symlinks, and keeps app state outside the vault.
- Untrusted note content is parsed for metadata only. Search snippets and backlink snippets are HTML-escaped before rendering.
- Drive uses least-privilege `drive.file`, PKCE S256, loopback redirect validation, state validation, and keychain token storage. Client secrets are not required.
- Drive sync aborts before applying a plan when the local scan is incomplete or when remote deletions exceed the mass-deletion guard, caps each transfer at 64 MiB with a per-run aggregate limit, and preserves local changes discovered during a download as conflict copies.
- Collaboration links must use HTTPS except for localhost development, keep the room key in the URL fragment, and match the configured server host. Insecure URLs, `?key=` links, and cross-host invites are rejected.
- Collaboration keys stay in the URL fragment and are never sent to the relay. Clients derive an AES-GCM 256 key with PBKDF2-SHA256, a room-specific salt, and 100,000 iterations; the Worker relays only opaque encrypted frames.
- The Worker limits message size, rooms, connections, and frame rate, and does not log payloads or room keys.
- The JavaScript and Rust dependency audits are clean for the current tree.
- Full security claims and deferred verification are listed in [SECURITY.md](../../SECURITY.md).

## Deferred work

The following work is intentionally not complete:

- Code signing, notarization or platform-equivalent signing, an updater, and a public release.
- Playwright end-to-end and visual regression tests.
- Excalidraw drawings embedded inside notes.
- Note rename/move and external file watchers.
- Favorites and Tags collection screens.
- Live validation with a real Google account, a deployed Cloudflare domain, and TURN.
- A dedicated review of collaboration authorization, key handling, and abuse controls.

## Related documents

- [Getting started](getting-started.md)
- [User guide](user-guide.md)
- [Development](development.md)
- [Testing](testing.md)
- [Collaboration](collaboration.md)
- [Google Drive](google-drive.md)
- [Roadmap](roadmap.md)
- [Security policy](../../SECURITY.md)
