# SourisBoard Privacy Policy

Last updated: 2026-12-10

SourisBoard is a local-first desktop application for Windows and Linux.

- **Vault data:** notes, drawings, canvases, and attachments are stored in the
  folder you choose. SourisBoard does not operate a server that stores your
  vault content.
- **Google Drive (optional):** if you connect Drive, SourisBoard requests only
  `https://www.googleapis.com/auth/drive.file`. It creates and accesses files in
  an app-created `SourisBoard` folder. OAuth access and refresh tokens are stored
  in your operating system keychain, never in the vault or logs.
- **Live collaboration (optional):** drawing data is synchronized peer-to-peer
  over WebRTC. The signaling service relays encrypted connection metadata and
  does not persist drawing content. Anyone with a room link can join; share it
  only with trusted people.
- **Telemetry:** SourisBoard does not include analytics or telemetry.
- **Logs:** local diagnostic logs must not contain OAuth tokens, room keys, or
  vault content.
- **Third-party services:** Google Drive is subject to Google's privacy policy.
  A self-hosted Cloudflare signaling deployment is controlled by its operator.
- **Contact:** open an issue at
  https://github.com/SourisCG/SourisBoard/issues.
