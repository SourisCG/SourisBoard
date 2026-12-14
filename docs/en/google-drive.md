# Google Drive

[README](../../README.md) · **English** · [Español](../es/google-drive.md)

SourisBoard can back up selected vault folders to a personal Google Drive and sync changes in both directions. The integration uses OAuth PKCE, the least-privilege `drive.file` scope, and OS keychain storage for tokens and optional custom OAuth client credentials.

The feature is implemented and tested with a mock Drive API and loopback OAuth tests. Sync safeguards abort before applying a plan when the local scan is incomplete or a mass remote deletion is detected, and local changes discovered during a download are preserved as conflict copies. A live Google account and production OAuth consent flow are not validated in CI. Test with non-critical data before relying on it.

## What SourisBoard can access

`drive.file` lets the app access only files it creates or files the user explicitly opens with it. It is not a general Drive permission and cannot browse your whole Drive.

SourisBoard:

- Finds or creates a folder named `SourisBoard` in My Drive.
- Mirrors selected top-level vault folders under that app folder.
- Uploads and downloads files you select.
- Stores access and refresh tokens in the OS keychain.
- Stores sync state in the app data directory, never in the vault.

It does not:

- Read unrelated Drive files.
- Delete files permanently. Remote deletions use the Drive trash.
- Run in the background. Sync starts only when you select **Sync now**.
- Upload Git metadata, `.trash`, `.sourisboard`, configured cache paths, indexes, or temporary files.
- Transfer a file larger than 64 MiB.

## Prerequisites

- SourisBoard running as the desktop app (`pnpm tauri dev` or a future installed build).
- A Google account.
- A Google Cloud project you control.
- The Google Drive API enabled.
- An OAuth consent screen configured.
- An OAuth client of type **Desktop app**.

Official builds include a Google OAuth client. You only need your own client if you want to use a different Google Cloud project. In that case, both the client ID and client secret are required; SourisBoard stores them in the OS keychain and never displays them again.

## Create the Google Cloud OAuth client

1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Create a project or select an existing one.
3. Open **APIs & Services > Library**, search for **Google Drive API**, and enable it.
4. Open **APIs & Services > OAuth consent screen**.
   - Choose the user type that fits your use. For personal testing, **External** with your account added as a test user is the usual choice.
   - Fill in the app name and support email.
   - Add the `https://www.googleapis.com/auth/drive.file` scope if the console asks you to declare scopes.
   - Add your Google account as a test user while the app is in testing.
5. Open **APIs & Services > Credentials > Create credentials > OAuth client ID**.
6. Choose **Desktop app** as the application type.
7. Create the client and copy the **client ID** and **client secret**. The ID looks like `1234567890-abc.apps.googleusercontent.com`.
8. Enter both values in SourisBoard under **Drive → Advanced → Use my own OAuth client**. The secret is stored in the OS keychain and is not shown again.

The app uses a loopback redirect on `127.0.0.1` with a random port and the path `/oauth/callback`. The system browser performs the consent flow, and the app receives the authorization code locally. The OAuth request includes PKCE S256 and a random `state` value that is validated on return.

## Connect SourisBoard

1. Open the **Drive** workspace in SourisBoard.
2. To use the built-in client, skip to step 3. To use your own client, open **Advanced → Use my own OAuth client**, enter the client ID and client secret, and select **Save custom client**.
3. Select **Connect Google Drive**.
4. In the browser, choose the Google account, review the `drive.file` access, and approve.
5. Return to SourisBoard. The app shows the connected account and storage quota when available.

If the browser is canceled or the callback does not match the request, the app reports the error and stores no tokens. The authorization callback times out after five minutes.

### Where credentials live

- Tokens are stored in the OS keychain under the service `sourisboard-drive`. The account name is the Google email when it can be read, otherwise `default`.
- A custom OAuth client ID and secret are stored together in the OS keychain under the account `oauth-client`. They are never written to `drive.json`, local storage, logs, or the UI after saving.
- Access tokens are refreshed automatically when they are expired or within 60 seconds of expiry. Google usually omits the refresh token on refresh, so SourisBoard preserves the previous refresh token.
- **Disconnect** deletes the keychain entry and clears the account state. Changing or clearing the custom OAuth client also disconnects the current account. Neither action deletes Drive files or vault content.

## Choose what to sync

The default selection is:

- `notes`
- `drawings`
- `canvases`
- `assets`

Uncheck a folder to exclude it, then select **Save selection**. Selecting **All folders** selects the four roots. If nothing is selected, **Sync now** transfers nothing.

Selection paths are vault-relative and must stay under one of the four content roots. Paths with `..`, absolute paths, control characters, or other roots are rejected. The app later sanitizes stored selections and falls back to the default roots if a stored selection becomes unusable.

## Sync semantics

Sync compares three states for each selected path:

- **Local:** exists or missing, MD5 content hash, local modification time.
- **Remote:** exists or missing, trashed or available, Drive MD5 (when provided), remote modification time.
- **Base:** the content hash and timestamps recorded at the last successful sync.

| Local                                        | Remote    | Result                                                                  |
| -------------------------------------------- | --------- | ----------------------------------------------------------------------- |
| Only local exists                            | Missing   | Upload.                                                                 |
| Only remote exists                           | Available | Download.                                                               |
| Both exist with identical content            | Available | Record the base only.                                                   |
| Local changed, remote unchanged              | Available | Upload.                                                                 |
| Remote changed, local unchanged              | Available | Download.                                                               |
| Both changed differently                     | Available | Create a conflict copy; do not overwrite either side.                   |
| Both created different content independently | Available | Create a conflict copy.                                                 |
| Local unchanged, remote deleted or trashed   | Missing   | Move the local file to `.trash/`.                                       |
| Local deleted, remote unchanged              | Available | Move the remote file to the Drive trash.                                |
| Local deleted, remote changed                | Available | Restore the remote file locally.                                        |
| Local changed, remote deleted                | Missing   | Keep the local content as a conflict copy and recreate the remote file. |
| Both missing                                 | Missing   | Drop the base entry.                                                    |

Deletions are deliberately conservative: SourisBoard propagates a deletion only when the surviving copy still matches the last synced base. If the survivor changed, the changed content is restored or preserved.

Additional safeguards:

- Sync aborts with `sync_incomplete` when the local vault scan cannot read every selected file, so a partial scan cannot plan deletions.
- Sync aborts with `mass_deletion_blocked` when a plan would delete more than 10 remote files or more than a quarter of the tracked files in one run.
- Transfers are capped at 64 MiB per file and 256 MiB aggregate per sync. Exceeding either limit stops the transfer with `download_too_large` or `content_too_large`.
- If a local file changes after planning but before a download replaces it, SourisBoard keeps the local content in a conflict copy and records `local_changed_before_overwrite`.

Files are read into memory for transfer and capped at 64 MiB. Git metadata, `.trash`, `.sourisboard`, `.cache`, `node_modules`, SQLite files, temporary files, `.DS_Store`, and `Thumbs.db` are excluded.

The sync manifest is stored as SQLite under `drive/<safe-vault-id>.sqlite3` in the app data directory. It records base states, remote IDs, and tombstones. Unresolved conflicts and the last sync time are stored in `drive.json`.

## Conflict copies

Conflict copies use a portable timestamp and keep the original extension:

```text
note (conflict 2026-12-09 123456).md
board (conflict 2026-12-09 123456) (2).excalidraw
```

The name is sanitized for Windows and Unix, limited to common filename length limits, and made unique among local and remote siblings.

Reasons shown in the Drive workspace:

- **Both sides created different content** — no shared base exists and the files differ.
- **Both sides modified the file** — both sides changed since the last sync.
- **Remote copy was deleted while the local file changed** — the local change must not be lost.
- **Local file changed during sync** — the local content was preserved in a conflict copy instead of being overwritten by a download.

Resolution choices:

- **Keep local:** upload the local original as the current remote file and remove the local conflict copy. The remote version is replaced.
- **Keep remote:** download the remote original over the local original and remove the conflict copy. The local version is replaced.
- **Keep both:** upload the local original and the conflict copy as two Drive files, preserving both versions.

Unresolved conflicts are listed in the Drive workspace. Resolve them before relying on that path to settle, because the original path remains in conflict until a choice is made.

## Run a sync

1. Connect Drive.
2. Choose and save folders.
3. Use the VS Code-style sync indicator (`↻ 0↓ 1↑`) in the title bar or open the **Drive** section to **Check**, **Pull**, **Push**, or **Sync now**.
4. Review the **Pending changes** list to see incoming (`↓`), outgoing (`↑`), and conflict items, or download individual files directly.
5. Watch the progress phases: scanning, comparing, uploading, downloading, deleting, and finalizing.
6. Review the uploaded, downloaded, conflicts, and errors counts, and resolve any conflict copies in the conflicts card.

When a vault has Drive sync enabled, SourisBoard checks for pending changes in the background when opening the vault, after local saves, and periodically while visible — without modifying files automatically until you trigger **Pull**, **Push**, or **Sync**.

You can also bring an existing vault from `My Drive / SourisBoard / ...` onto a new device from the **Vaults on Google Drive** card: choose the default location (`Documents/SourisBoard`) or pick a custom folder, and SourisBoard creates, links, downloads, and opens it.

Only one sync or conflict resolution runs at a time. Starting another while one is active returns `sync_in_progress`. If a file fails, the run continues and reports an error count; the last error code appears in status.

Sync may also abort before changing files when the local scan is incomplete or the mass-deletion guard trips. The Drive workspace explains why it stopped and asks you to fix permissions, the folder selection, or pending conflicts before retrying. Files above the transfer limit fail with a clear size error instead of being truncated.

## Disconnect

Select **Disconnect** in the Drive workspace. SourisBoard deletes the keychain entry, clears the account, quota, and connection state, and keeps Drive files and vault content untouched.

To reconnect, configure the built-in or custom OAuth client if needed and connect again. Google may show the consent screen again.

## Troubleshooting

| Symptom                                                | Likely cause                                                           | Action                                                                               |
| ------------------------------------------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `Add a Google OAuth client ID before connecting.`      | No OAuth client is configured.                                         | Use the built-in client or save a custom client ID and secret.                       |
| `Google sign-in was cancelled.`                        | The browser was closed, consent was denied, or the callback timed out. | Start the connection again and finish in the browser.                                |
| `The sign-in response did not match this request.`     | The OAuth state check failed.                                          | Retry. Do not use a stale callback URL.                                              |
| `Your Google session expired. Reconnect Google Drive.` | The refresh token is missing, revoked, or invalid.                     | Disconnect and connect again.                                                        |
| `Google Drive denied access to this file or folder.`   | The app lacks access or the file is outside `drive.file`.              | Confirm the file is in the SourisBoard app folder or explicitly opened with the app. |
| `Google Drive is rate limiting requests.`              | Drive returned `429` or repeated `5xx`.                                | Wait and retry; the client already retries idempotent requests with backoff.         |
| `A sync is already running.`                           | Another sync or resolution is active.                                  | Wait for it to finish.                                                               |
| `The file content is not valid.` or a 64 MiB error     | A file is too large or a downloaded document is invalid.               | Reduce the file size or exclude it from sync.                                        |
| `Sync aborted … local vault scan was incomplete`       | A selected file or folder cannot be read.                              | Fix folder permissions or unreadable files, then retry.                              |
| `Sync aborted … would delete many Drive files at once` | The mass-deletion guard blocked a suspicious plan.                     | Check the folder selection and that the vault is fully available, then retry.        |
| `Sync aborted … exceeds the 64 MiB limit`              | A Drive file is larger than the transfer limit.                        | Reduce or exclude the file, then retry.                                              |
| Connected but nothing transfers                        | The selection is empty or the folders are empty.                       | Save at least one folder and confirm it contains files.                              |
| Keychain error                                         | The OS keychain is locked or unavailable.                              | Unlock the keychain or check the platform credential service.                        |
| Conflict copy appears after every sync                 | The conflict was not resolved.                                         | Choose keep local, keep remote, or keep both.                                        |

Do not paste tokens, client secrets, or personal file names into public issues.

## Security and privacy

- The app requests only `drive.file`.
- PKCE S256 protects the authorization code exchange.
- The loopback redirect accepts only `127.0.0.1` or `localhost` with an explicit port and rejects fragments and userinfo.
- The OAuth state value is validated before the code is exchanged.
- Tokens are stored in the OS keychain and redacted from debug output.
- A custom client ID and secret are stored only in the OS keychain under `oauth-client`; the app never displays them after saving.
- Built-in OAuth credentials are compiled into official builds and are never written to user settings or the frontend.
- Sync is selective and manual. The app does not scan unrelated Drive files.
- Sync aborts on an incomplete local scan or a mass remote deletion, enforces per-file and per-run transfer limits, and preserves local changes discovered during a download as conflict copies.
- Conflict handling preserves content instead of silently overwriting.
- Drive state and manifests stay outside the vault.
- The integration does not provide end-to-end encryption. Google can read files stored in Drive, and local vault files are not encrypted by SourisBoard.

Deferred verification:

- A live consent flow with an external app in production status.
- Token refresh over long periods and keychain behavior on Windows and Linux.
- Large files, interrupted transfers, and every conflict combination against a real account.
- A dedicated review of Drive error handling and deletion behavior.

## Related documents

- [User guide](user-guide.md)
- [Architecture](architecture.md)
- [Testing](testing.md)
- [Security policy](../../SECURITY.md)
- [Roadmap](roadmap.md)
