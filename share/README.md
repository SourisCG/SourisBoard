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

The Cloudflare Pages files are copied from `share/public` into the build:

- `_headers` sets the strict CSP, `Referrer-Policy: no-referrer`, and
  `Cache-Control: no-store` for `/r/*` and the app entry point.
- `_redirects` rewrites `/r/*` to `/index.html` for the SPA route.

## Deploy to Cloudflare Pages

1. Deploy the Worker and its Durable Object first, following
   [`infra/cloudflare/README.md`](../infra/cloudflare/README.md).
2. Create a Pages project from this repository. Use the repository root as the
   project root, `pnpm install && pnpm --dir share build` as the build command,
   and `share/dist` as the output directory.
3. Add the production custom domain, for example `sourisboard.souriscg.dev`, to the
   Pages project.
4. Configure the Worker route `sourisboard.souriscg.dev/signal/*` as described in the
   Worker README. Pages serves `/r/*`; the Worker handles `/signal/*` on the same
   hostname so the page can use same-origin `wss://` signaling.
5. No environment variables or secrets are required by the share page.

Direct upload also works:

```bash
pnpm --dir share build
npx wrangler pages deploy share/dist --project-name sourisboard-share
```

A custom domain is required in production. The share page derives the signaling
base URL from `window.location.origin`, so a separate `*.workers.dev` hostname
would not be same-origin and is not supported without changing the client code.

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
