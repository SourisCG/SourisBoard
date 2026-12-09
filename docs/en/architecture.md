# Architecture

[README](../../README.md) · **English** · [Español](../es/architecture.md)

This page describes the intended architecture of SourisBoard and separates what exists today from what is still planned.

## Purpose

SourisBoard is a local-first desktop app for notes, drawings, and canvases. A vault is a plain folder that can be copied, moved, backed up, or committed to Git. The app may add optional Google Drive sync and peer-to-peer collaboration, but neither is required for local work.

## Current status

| Area                             | Status                                   |
| -------------------------------- | ---------------------------------------- |
| `souris-core` vault and registry | Implemented with tests                   |
| React design foundation          | Implemented, not yet runnable end to end |
| Tauri 2 host and command bridge  | In progress                              |
| SQLite FTS5 index                | Planned                                  |
| Drive sync                       | Planned                                  |
| Live collaboration               | Planned                                  |

Phase 0 is still in progress. The Rust workspace currently contains only `souris-core`; `souris-drive` and `souris-collab` are reserved directories. The Tauri host and frontend entry point are being wired.

## System overview

```text
┌────────────────────────────────────────────────────┐
│ Tauri webview                                      │
│ React + TypeScript + CSS Modules + Radix           │
│ Milkdown, Excalidraw, React Flow (planned)         │
└────────────────────────┬───────────────────────────┘
                         │ Tauri commands and events
┌────────────────────────▼───────────────────────────┐
│ Rust backend                                       │
│ souris-core   vault, registry, files, index         │
│ souris-drive  Google Drive sync (planned)          │
│ souris-collab live collaboration (planned)         │
└───────────────┬──────────────────────┬─────────────┘
                │                      │
      Vault folder              App-managed storage
      portable user files       registry, index,
                                sync state, logs
```

The webview owns presentation and local UI state. The Rust backend owns filesystem access, persistence, sync, and collaboration transport. The frontend must not write vault files directly.

## Components

### Frontend (`src/`)

- React and TypeScript with strict compiler settings.
- Pure CSS Modules plus design tokens; no CSS framework.
- Radix UI primitives for dialogs, tooltips, and accessible overlay behavior.
- `src/lib/tauri.ts` wraps the Tauri command boundary and falls back to a clear error when running outside Tauri.
- `src/i18n` provides English and Spanish strings. The app auto-detects language and falls back to Spanish.
- `src/styles/tokens.css` defines the violet-accented light and dark themes, spacing, typography, and motion tokens.
- `src/components` holds shared UI primitives; `src/pages` holds onboarding, workspace, and UI lab screens.

Milkdown, Excalidraw, and React Flow are part of the product design but are not integrated into the frontend yet.

### Tauri host (`src-tauri/`)

The Tauri 2 host is being wired. It will expose a small command surface to the frontend and keep privileged operations in Rust. The frontend command contract currently includes:

- `get_default_vault_path`
- `list_vaults`
- `create_vault`
- `open_vault`
- `remove_vault`
- `move_vault`
- `get_active_vault`

These commands are declared in `src/lib/tauri.ts`; matching Tauri handlers are still pending. The host also owns the custom titlebar window controls and, later, secure storage for OAuth credentials.

### Rust crates

| Crate           | Responsibility                                                                                    | Status                             |
| --------------- | ------------------------------------------------------------------------------------------------- | ---------------------------------- |
| `souris-core`   | Vault marker and lifecycle, registry, atomic file writes, filesystem helpers, future index access | Implemented for vault and registry |
| `souris-drive`  | OAuth PKCE, Drive API access, selective bidirectional sync, sync state                            | Planned                            |
| `souris-collab` | Room lifecycle, Yjs document handling, WebRTC signaling client, optional TURN                     | Planned                            |

The Cargo workspace at the repository root currently includes only `souris-core`.

### Share page and infrastructure

- `share/` will contain the static collaboration share page deployed to Cloudflare Pages.
- `infra/cloudflare/` will contain the Cloudflare Worker and Durable Object signaling service.
- A room URL has the form `https://<domain>/r/<roomId>#<roomKey>`.
- Signaling is planned to use free Cloudflare Worker/Durable Object tiers. TURN is optional.
- LAN and manual-code fallbacks are planned for cases where direct connectivity or signaling is unavailable.

The production domain and Cloudflare resources are not configured yet.

## Repository layout

| Path                                  | Purpose                                                        | Status                |
| ------------------------------------- | -------------------------------------------------------------- | --------------------- |
| `src/`                                | React frontend, components, pages, i18n, theme, Tauri wrappers | Foundation present    |
| `src-tauri/`                          | Tauri 2 host, capabilities, icons, Rust command handlers       | Reserved; being wired |
| `crates/souris-core/`                 | Vault, registry, atomic writes, tests                          | Implemented           |
| `crates/souris-drive/`                | Google Drive sync crate                                        | Reserved              |
| `crates/souris-collab/`               | Live collaboration crate                                       | Reserved              |
| `share/`                              | Static room/share page                                         | Planned               |
| `infra/cloudflare/`                   | Worker and Durable Object signaling                            | Planned               |
| `tests/e2e/`                          | End-to-end desktop tests                                       | Reserved              |
| `tests/visual/`                       | Visual regression tests                                        | Reserved              |
| `scripts/`                            | Repository checks for i18n and documentation parity            | Present               |
| `docs/en/`, `docs/es/`                | Bilingual documentation                                        | Present               |
| `Cargo.toml`                          | Rust workspace manifest                                        | Present; core only    |
| `package.json`, `pnpm-workspace.yaml` | Frontend scripts and workspace definition                      | Present               |

## Data model

### Vault marker

Every vault contains `.sourisboard/vault.json`. The marker is the source of truth for the vault identity, so a vault can be moved or copied outside the app without losing its identity.

| Field           | Type   | Notes                                         |
| --------------- | ------ | --------------------------------------------- |
| `id`            | string | UUID v4, created once                         |
| `name`          | string | Display name, trimmed, at most 120 characters |
| `formatVersion` | number | Currently `1`                                 |

Validation rejects empty IDs, unsupported format versions, malformed JSON, and names containing path separators or NUL bytes. The marker is written atomically and with a trailing newline.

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

- Notes are plain Markdown files.
- Drawings are Excalidraw scene files.
- Canvases are SourisBoard JSON documents.
- Assets hold images and other referenced media.
- `.trash/` is reserved for recoverable deletions.

The current core creates `.sourisboard/`, `notes/`, `drawings/`, `canvases/`, and `assets/`. `.trash/` is not created yet. Its retention and restore rules are still to be defined.

### Vault registry

The multi-vault registry lives outside the vault in the platform-specific configuration directory, in a file named `vaults.json`.

- Schema version: `1`.
- Records contain `id`, `name`, `path`, `createdAt`, and `lastOpenedAt`.
- Timestamps are RFC 3339 with milliseconds in UTC.
- Records are sorted by most recently opened, then name, then ID.
- Missing registry files are treated as an empty registry.
- The registry is written atomically and deterministically.
- A missing or damaged registry is intended to be recoverable by scanning known locations; the automatic recovery flow is not implemented yet.

### Index and sync state

The SQLite FTS5 index and sync state will live outside the vault in app-managed storage. They are rebuildable state, not user documents.

- The index will contain note text and must be treated as sensitive local data.
- Sync checkpoints must never be committed to Git or written into the vault.
- Exact platform paths and migration rules are not finalized.

## Write and recovery model

`souris-core` writes files through a shared atomic helper:

1. Create a temporary file in the destination directory.
2. Write the complete payload.
3. Flush and sync the file.
4. Rename it over the destination.
5. On Unix, sync the parent directory on a best-effort basis.

This prevents partially written vault markers and registry files. The registry is serialized from a sorted copy so identical logical state produces identical bytes.

Vault creation allows an existing non-empty directory, which makes it possible to turn a Git checkout into a vault. An existing vault marker is rejected. Moving a vault preserves the marker and its ID; cross-filesystem moves perform a recursive copy, verify the result, and then remove the source.

Automatic repair, conflict recovery, and trash restoration are planned.

## Key flows

### Create a vault

The app chooses a path, validates the name, creates the marker and content directories, and registers the vault. The current core implements the filesystem part; the Tauri command and UI flow are being wired.

### Open and detect a vault

Opening a vault validates the marker and format version. Detection checks for the presence of `.sourisboard/vault.json`. A folder without a marker is not a vault.

### Move a vault

A vault can be moved to a missing path or an empty directory. Moving into itself, onto a file, or onto a non-empty directory is rejected. The registry path is updated after a successful move.

### Recover a vault

Because the marker is the source of truth, a vault can be re-registered from its folder. Automatic discovery and recovery are planned.

### Search

Planned: a background indexer writes to a local SQLite FTS5 database outside the vault and serves ranked search results to the frontend. The index must be safe to delete and rebuild.

### Google Drive sync

Planned: OAuth PKCE with the `drive.file` scope, user-selected content, bidirectional sync, and sync state stored outside the vault. Conflict resolution and deletion propagation are not finalized.

### Live collaboration

Planned: an Excalidraw scene is synchronized through a Yjs document over WebRTC. Signaling uses a Cloudflare Worker and Durable Object; the static share page is hosted on Cloudflare Pages. The room key is carried in the URL fragment. TURN, LAN, and manual-code fallbacks are optional paths. The full key-handling and authorization design still needs a security review before release.

## Key decisions

- **Local-first, plain-folder vaults.** User content stays in portable files; no proprietary database is required to read it.
- **Separate app state.** Registry, index, and sync state live outside the vault so the folder remains clean and Git-friendly.
- **Deterministic atomic writes.** File updates must not leave partial documents or noisy diffs.
- **Tauri 2 with a Rust backend.** Privileged file and network work stays out of the webview.
- **React, TypeScript, CSS Modules, Radix.** The UI is custom, accessible, and free of a CSS framework.
- **Explicit product stack.** Milkdown, Excalidraw, React Flow, SQLite FTS5, WebRTC, and Yjs are planned integrations, not current features.
- **Bilingual by default.** User-facing strings and documentation are maintained in English and Spanish.
- **GPL-3.0.** The app and contributions are licensed under GPL-3.0.

## Deferred decisions and user setup

The following items are intentionally deferred and must be configured by the project owner before the related features ship:

- Production domain for room links and the static share page.
- Cloudflare account, Pages project, Worker, Durable Object namespace, and secrets.
- Google Cloud project, OAuth consent screen, desktop OAuth client, and redirect handling.
- Optional TURN service and credentials.
- Windows/Linux code-signing certificates and release pipeline.
- Sync conflict policy, trash retention, index schema and migration strategy.
- Collaboration key handling, authorization, and end-to-end security review.

No credentials or production identifiers belong in the repository.

## Related documents

- [Getting started](getting-started.md)
- [Development](development.md)
- [Testing](testing.md)
- [Roadmap](roadmap.md)
- [Security policy](../../SECURITY.md)
