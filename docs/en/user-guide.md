# User guide

[README](../../README.md) · **English** · [Español](../es/user-guide.md)

This guide describes the behavior of the SourisBoard desktop app. For installation from source, see [Getting started](getting-started.md).

## Concepts

- **Vault:** a normal folder containing a `.sourisboard/vault.json` marker and your content.
- **Note:** a Markdown file, usually under `notes/`.
- **Drawing:** an Excalidraw scene stored as a `.excalidraw` file.
- **Canvas:** a SourisBoard board stored as a `.canvas.json` file with note and drawing cards.
- **App state:** the registry, search index, Drive settings, and Drive manifest. It lives outside the vault.
- **Room:** an ephemeral collaboration session identified by a room ID and protected by a room key.

## Vaults

### Create a vault

On the first-run screen:

- **Create default vault** uses your Documents folder (or home folder as a fallback) and creates `SourisBoard`.
- **Create vault** asks for a folder and creates the vault there.
- **Open folder as vault** registers an existing vault folder.

A vault can be created inside an existing non-empty folder, including a Git checkout. SourisBoard writes `.sourisboard/vault.json`, `notes/`, `drawings/`, `canvases/`, and `assets/`, and refuses to overwrite an existing marker.

### Switch, move, remove, and close

Use the vault menu at the top of the sidebar:

- **Recent vaults** lists registered vaults. Selecting one opens it.
- **Create default vault**, **Create vault**, and **Open folder as vault** add another vault.
- **Move vault** copies the vault to a new location, verifies the copy, removes the old folder, and keeps the same vault ID. The destination must be missing or an empty folder; moving inside the vault is rejected.
- **Remove from registry** removes the entry from SourisBoard only. **Your files are not deleted.**
- **Close vault** returns to the onboarding screen without removing the registry entry.

SourisBoard restores the most recently opened vault at startup. If the registry is corrupt, it preserves the file as `vaults.json.corrupt-<timestamp>` and starts with an empty registry instead of discarding it.

### Vault contents

```text
my-vault/
  .sourisboard/vault.json
  notes/
  drawings/
  canvases/
  assets/
  .trash/
```

- `.sourisboard/vault.json` stores the stable ID, display name, and format version.
- `.trash/` contains recoverable deletions grouped by timestamp. There is no trash browser or restore command yet; restore files with normal file tools.
- Do not put indexes, caches, credentials, or sync state inside the vault.

## Notes

### Create and edit

1. Open the **Notes** section.
2. Select **New note**.
3. Enter a title and an optional vault-relative folder. Leave the folder empty to use `notes/`.
4. Write in the Milkdown Crepe editor.

The title becomes a safe filename slug. Duplicate titles receive `-2`, `-3`, and so on. A new note starts with `# Title`; the displayed note title comes from frontmatter `title`, then the first H1 heading, then the filename stem.

Notes save automatically 800 ms after you stop typing. `Ctrl+S`/`Cmd+S` saves immediately. The header shows whether the note is saved, unsaved, saving, in conflict, or in error.

### Search, backlinks, and tags

- Type at least two characters in the note search field. Results are ranked by SQLite FTS5 and include a highlighted snippet. Search is case-insensitive and accent-insensitive.
- The side panel lists notes that link to the open note. Links can use `[[Wiki links]]`, `[[Target|label]]`, or Markdown links to `.md` files.
- Tags come from body text such as `#project` and from frontmatter `tags`.
- Use `Ctrl+P`/`Cmd+P` or `Ctrl+K`/`Cmd+K` to focus search, and `Ctrl+N`/`Cmd+N` to create a note.

Search and backlinks use the local index. SourisBoard updates the index when it creates, saves, or deletes notes. It does not watch external file changes yet; notes edited outside the app appear in the note list but may not appear in search until the index is rebuilt. Deleting the index is safe because it is rebuildable state.

### Save conflicts

If a note changes on disk after you open it, SourisBoard refuses to overwrite it silently. The editor shows a conflict:

- **Reload** discards your unsaved editor changes and loads the disk version.
- **Overwrite** saves the editor version over the disk version.

While a note is in conflict or error state, switching notes or deleting it is blocked until you resolve the problem.

### Delete a note

Select the trash button in the note header and confirm. The note moves to `.trash/<timestamp>/<original-path>`; it is not permanently erased by the app.

## Drawings

1. Open **Drawings** and select **New drawing**.
2. Enter a title. The file is created as `drawings/<slug>.excalidraw`.
3. Draw with the embedded Excalidraw editor.

Drawings save automatically about one second after a change. The save button saves immediately, and the delete button moves the drawing to `.trash/` after confirmation. A changed file on disk produces the same reload/overwrite conflict choices as notes.

The collaboration button in the drawing header opens the live collaboration dialog. See [Collaboration](#collaboration) below.

Drawing files are Excalidraw JSON scenes. The app validates that they are JSON and limits a document to 64 MiB. Excalidraw drawings cannot yet be embedded inside a note; this is on the [Roadmap](roadmap.md).

## Canvases

1. Open **Canvases** and select **New canvas**.
2. Enter a title. The file is created as `canvases/<slug>.canvas.json`.
3. Open the palette and add notes or drawings as cards.
4. Drag cards to arrange them and drag between handles to connect them.
5. Double-click a card to open its note or drawing.

Select a card or connection and use the delete-selection button to remove it. The canvas serializes `nodes` and `edges` to JSON and saves automatically about one second after a change. Use `Ctrl+S`/`Cmd+S` to save immediately.

Opening a linked note or drawing first flushes unsaved canvas changes, then switches sections. The canvas itself does not embed the editor for the linked document.

## Collaboration

Live collaboration is for one open drawing at a time. It synchronizes Excalidraw elements, embedded files, pointers, selections, and participant presence through a Yjs document over WebRTC.

### Configure the server

1. Open **Settings**.
2. Enter a collaboration server origin, for example `https://sourisboard.souriscg.dev`.
3. Select **Save server**.

The base URL is used to build room links (`https://<domain>/r/<roomId>#<roomKey>`) and the signaling WebSocket (`wss://<domain>/signal/<roomId>`). A build can provide a default with `VITE_COLLAB_BASE_URL`; the value saved in Settings overrides it.

The server and share page must be deployed first. See [Collaboration setup](collaboration.md).

### Create or join a room

1. Open a drawing and select the collaboration button.
2. To create a room, keep the **Create room** tab and select **Start collaborating**. Copy the room link or the `roomId:roomKey` code.
3. To join, open **Join room** and paste a full room URL, a `sourisboard://room/...` link, or a `roomId:roomKey` code.

Participants appear in the dialog. Select another participant to follow their viewport. The status indicator shows connecting, waiting, synced, or offline. If the connection drops, local editing continues and changes synchronize when the session reconnects.

Select **Stop collaborating** to end the session for your app. The room key is never written into the drawing file.

### Share page

The static share page at `/r/<roomId>#<roomKey>` lets a guest join from a browser without installing SourisBoard. The page asks for a display name, then opens the whiteboard. It has no account system, analytics, or cloud document storage.

On the share page, **End and remove link** clears the key from that tab and closes the session. It does not delete the drawing and does not revoke the link for other participants. Treat room links as sensitive capability URLs.

TURN is not exposed in the UI yet. The collaboration session API accepts additional ICE servers, but the default configuration uses Cloudflare STUN only. Restrictive networks may block direct WebRTC connections.

## Google Drive

Google Drive support is optional and manual. It synchronizes selected top-level folders to a `SourisBoard` folder in your Google Drive.

### Connect

1. Create a Google Cloud OAuth Desktop app client as described in [Google Drive setup](google-drive.md).
2. Open the **Drive** workspace.
3. Paste the OAuth client ID and select **Save client ID**.
4. Select **Connect Google Drive**. SourisBoard opens the system browser and waits on a loopback callback.
5. Sign in, review the `drive.file` consent, and return to the app.

The Drive workspace shows the connected account, storage quota, last sync time, folder selection, sync activity, and unresolved conflicts. Tokens are stored in the OS keychain, not in the vault.

### Select folders and sync

The default selection is `notes`, `drawings`, `canvases`, and `assets`. Uncheck folders you do not want to upload, then select **Save selection**.

Select **Sync now** to run a two-way sync. SourisBoard compares local files with the Drive app folder and the last synced state:

- A file only on one side is uploaded or downloaded.
- A file changed on one side is uploaded or downloaded.
- A file already identical on both sides is recorded as synced.
- Both sides changing differently creates a conflict copy instead of overwriting data.
- A deletion is propagated only when the surviving copy still matches the last synced state. A changed survivor is restored or kept as a conflict copy.

Sync is manual; there is no background daemon. Files are transferred in memory and limited to 64 MiB each. Git metadata, `.trash`, `.sourisboard`, configured cache paths, `node_modules`, SQLite files, temporary files, `.DS_Store`, and `Thumbs.db` are excluded.

Sync also aborts before changing files when the local scan is incomplete or it would delete many Drive files at once. Files above the transfer limit fail instead of being truncated. Fix folder permissions, the folder selection, or pending conflicts and retry; the Drive workspace explains the reason in each case.

### Conflicts

Conflicts appear in the Drive workspace with one of these reasons:

- Both sides created different content.
- Both sides modified the file.
- The remote copy was deleted while the local file changed.
- The local file changed during sync; its content was saved in a conflict copy instead of being overwritten.

SourisBoard writes a copy named like `note (conflict 2026-12-09 123456).md` in the same folder. Use one of:

- **Keep local**: upload the local original and remove the local conflict copy.
- **Keep remote**: download the remote original over the local original and remove the conflict copy.
- **Keep both**: upload the local original and the conflict copy as separate Drive files.

Resolve conflicts before continuing regular syncs. Deletions performed by Drive sync move local files to `.trash/` rather than erasing them.

### Disconnect

Select **Disconnect** to delete the stored tokens from the OS keychain and clear the connected account state. Disconnecting does not delete files from Google Drive or from the vault.

The integration has been tested against a fake Drive API and loopback OAuth tests, not a live production account in CI. See [Google Drive](google-drive.md) for setup, security, and troubleshooting.

## Appearance and language

Open **Settings** to choose:

- **Theme:** System, Light, or Dark. The preference is stored locally.
- **Language:** Español or English. The app auto-detects the system language and uses Spanish as the fallback for missing keys.

The document language updates the accessibility language of the UI. The custom titlebar supports dragging the window and the usual minimize, maximize, restore, and close controls.

## Data safety

- The vault is not encrypted. Use full-disk encryption and filesystem permissions if the data is sensitive.
- Back up the vault folder with your normal backup tool. The search index and Drive manifest are rebuildable or disposable, but Drive base state helps avoid unnecessary transfers.
- Do not edit `.sourisboard/vault.json` by hand. A damaged marker makes the folder fail vault validation.
- Keep only one app instance per collaboration session to avoid confusing edit streams.
- Never commit OAuth tokens, room keys, client secrets, or personal notes to a repository.

## Related documents

- [Getting started](getting-started.md)
- [Collaboration](collaboration.md)
- [Google Drive](google-drive.md)
- [Architecture](architecture.md)
- [Testing](testing.md)
- [Roadmap](roadmap.md)
