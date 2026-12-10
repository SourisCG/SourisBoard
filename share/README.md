# SourisBoard share page

Static React/Vite share page for SourisBoard collaboration rooms. It hosts the
guest view of a peer-to-peer Excalidraw whiteboard and talks to the Cloudflare
signaling Worker in `infra/cloudflare`.

## Room links

A room link looks like:

```text
https://sourisboard.souriscg.dev/r/<roomId>#<roomKey>
```

`roomId` is a URL-safe identifier (16-128 characters). `roomKey` lives only in
the URL fragment (`#...`), so browsers never send it to Pages or to the Worker.
The page reads the room from the path and the key from the fragment, then calls
`@souris/collab` to create the Yjs/WebRTC session.

The static app only does collaboration. It has no vault, note, Drive, account,
telemetry, or analytics integration.

## Requirements

- Node.js 20 or newer
- pnpm for the workspace
- `@souris/collab` available at `packages/collab` in this repository

The workspace already lists `share` in `pnpm-workspace.yaml`. After both
workspace packages exist, install from the repository root:

```bash
pnpm install
```

## Development

Start the signaling Worker locally first:

```bash
pnpm --dir infra/cloudflare dev
```

The Worker listens on `http://127.0.0.1:8787`. Then start the share page:

```bash
pnpm --dir share dev
```

Vite serves the app on `http://localhost:5173` and proxies `/signal` (including
WebSocket upgrades) to the local Worker, so the browser still uses a same-origin
signaling URL. Open a link such as:

```text
http://localhost:5173/r/0123456789abcdef0123#local-test-key
```

The exact room ID must have 16-128 URL-safe characters. Use two browser windows
with the same link to test collaboration.

## Build

```bash
pnpm --dir share build
```

The static output is written to `share/dist`. The build runs TypeScript first
and then Vite.

The Workers static asset files are copied from `share/public` into the build:

- `_headers` sets the strict CSP, `Referrer-Policy: no-referrer`, and
  `Cache-Control: no-store` for `/r/*` and the app entry point.

## Deploy with the signaling Worker

The share page is served by the same Cloudflare Worker as signaling. No separate
Pages project is required.

1. Build the share output:

   ```bash
   pnpm --dir share build
   ```

2. Authenticate Wrangler:

   ```bash
   pnpm --dir infra/cloudflare exec wrangler login
   ```

3. Deploy from the Worker directory:

   ```bash
   pnpm --dir infra/cloudflare exec wrangler deploy
   ```

The Worker uploads `share/dist` as Workers Assets, serves `/r/*` with SPA
fallback, handles `/signal/*` for y-webrtc, and exposes `/healthz`. The custom
domain `sourisboard.souriscg.dev` is declared in `infra/cloudflare/wrangler.toml`.

`share/public/_headers` is copied into the build and applies the CSP,
`Referrer-Policy: no-referrer`, and cache headers. `_redirects` is not needed
because Workers Assets uses `not_found_handling = "single-page-application"`.

## Security notes

- The room key is kept in the URL fragment and is never sent in an HTTP request
  or WebSocket URL. It is passed to `@souris/collab`, which configures the
  y-webrtc room password.
- The Worker sees the room ID and opaque, encrypted signaling payloads. It does
  not need the room key.
- The page has no analytics, accounts, cookies, or third-party HTTP requests.
  It uses the same-origin signaling endpoint, the configured STUN server, and
  direct WebRTC peer connections.
- The strict CSP in `_headers` prevents inline scripts, framing, plugins, and
  third-party asset loading.
- Treat room links as sensitive. Anyone with a valid link can attempt to join;
  the room key is the capability.

## Troubleshooting

- **"No signal" / signaling warning**: the Worker route, custom domain, or
  WebSocket proxy is not reachable. Check `/healthz` on the Worker hostname and
  confirm `/signal/*` is routed to the Worker.
- **Invalid link**: the path must be `/r/<roomId>` and the fragment must contain
  a non-empty key. Ask the room owner for a fresh link.
- **No peers yet**: signaling can be connected while nobody else is in the room.
  The page shows "Waiting for participants" in that case.
- **Enterprise networks**: WebRTC may fail on restrictive networks that block
  peer-to-peer traffic. TURN is not included in this version.
