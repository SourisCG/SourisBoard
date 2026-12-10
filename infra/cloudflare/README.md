# SourisBoard signaling Worker

Cloudflare Worker and Durable Object signaling service for SourisBoard rooms. It
implements the `y-webrtc` signaling protocol over WebSockets and is designed to
run on Cloudflare's free plan with SQLite-backed Durable Objects.

The static share page lives in `share/` and is served by Cloudflare Pages. In
production both must share a hostname, for example:

- `https://sourisboard.souriscg.dev/r/<roomId>#<roomKey>`: Cloudflare Pages
- `wss://sourisboard.souriscg.dev/signal/<roomId>`: this Worker

## Files

| Path                    | Purpose                                                         |
| ----------------------- | --------------------------------------------------------------- |
| `src/index.ts`          | Worker routes, room hashing, room and registry Durable Objects  |
| `src/protocol.ts`       | Pure protocol parsing, topic validation, fan-out, rate limits   |
| `test/protocol.test.ts` | Unit tests that do not need Miniflare                           |
| `wrangler.toml`         | Worker, Durable Object binding, SQLite migration, route example |

## Install

This directory is intentionally not part of the root pnpm workspace. Install its
dev dependencies separately, ignoring the root workspace:

```bash
pnpm --dir infra/cloudflare install --ignore-workspace
```

The repository root also needs its normal workspace install before the share page
can be built. If you prefer npm, run `npm install` from `infra/cloudflare`.

## Local development

```bash
pnpm --dir infra/cloudflare dev
```

`wrangler dev` starts a local Worker on `http://127.0.0.1:8787` by default. The
share page's Vite config proxies `/signal` (including WebSocket upgrades) to that
address, so the browser uses same-origin signaling during development.

Run the pure protocol tests:

```bash
pnpm --dir infra/cloudflare test
```

Run the Worker type check:

```bash
pnpm --dir infra/cloudflare typecheck
```

The unit tests import only `src/protocol.ts`; they do not start Miniflare or a
Durable Object.

## Deploy

```bash
pnpm --dir infra/cloudflare deploy
```

Before the first deploy, authenticate with Cloudflare:

```bash
npx wrangler login
```

The `wrangler.toml` file creates the `SIGNAL_ROOMS` Durable Object binding and a
`SignalRoom` SQLite-backed class with migration tag `v1`. It also creates the
`SIGNAL_REGISTRY` binding and `SignalRegistry` class with migration tag `v2`; the
registry enforces the global room cap. Do not change an existing migration tag
after deployment; add a new migration for future changes.

### Custom domain and Pages routing

1. Deploy the share page to Cloudflare Pages (see `share/README.md`).
2. Add `sourisboard.souriscg.dev` as a custom domain on the Pages project.
3. Create Worker routes for the same hostname:

   ```toml
   [[routes]]
   pattern = "sourisboard.souriscg.dev/signal/*"
   zone_name = "souriscg.dev"

   [[routes]]
   pattern = "sourisboard.souriscg.dev/healthz"
   zone_name = "souriscg.dev"
   ```

   The routes are commented out in `wrangler.toml`; uncomment them and replace
   the example domain and zone before deploying. `/signal/*` is required for the
   share page. `/healthz` is optional but makes the same-domain health check work;
   otherwise use the Worker's `*.workers.dev/healthz` URL during rollout.

4. Confirm the page's signaling request reaches the Worker. Cloudflare Workers
   routes take precedence over Pages for the matching `/signal/*` path, while
   `/r/*` continues to be served by Pages.

If you use a different domain, use the same hostname for both the Pages custom
domain and the Worker route. The share page derives its signaling base URL from
`window.location.origin`; a separate `*.workers.dev` hostname is not same-origin
and will not work without changing client code.

### Health check

```bash
curl https://sourisboard.souriscg.dev/healthz
```

Expected response:

```json
{ "ok": true, "service": "sourisboard-signal" }
```

## Protocol

The Worker exposes a WebSocket endpoint:

```text
GET /signal/:roomId
Upgrade: websocket
```

- `roomId` must match `[A-Za-z0-9_-]{16,128}`.
- The Worker hashes `roomId` with SHA-256 and uses the hex digest with
  `idFromName`, so each room maps deterministically to one Durable Object.
- Non-WebSocket requests return `426 Upgrade Required`. Other paths return `404`.
- `/healthz` returns `200` JSON.

The Durable Object speaks the `y-webrtc` signaling server protocol:

```json
{"type":"subscribe","topics":["<roomId>"]}
{"type":"unsubscribe","topics":["<roomId>"]}
{"type":"publish","topic":"<roomId>","data":{...}}
{"type":"ping"}
```

- `ping` receives `{"type":"pong"}`.
- `subscribe` and `unsubscribe` only accept the room's own topic.
- `publish` is broadcast to every connection subscribed to the topic, including
  the sender, matching the upstream `y-webrtc` server. The outgoing message gets a
  `clients` count field.
- `publish` data is opaque to the Worker. With a room password, y-webrtc encrypts
  the signaling payload before sending it, and the Worker only sees the encrypted
  blob.

Protections:

- Maximum WebSocket message: 64 KiB.
- Maximum topics per message and per connection: 8, but only the room topic is
  accepted.
- Maximum connections per room: 32.
- Global room cap: 1000 active/recent rooms, tracked by the `SignalRegistry`
  Durable Object. New rooms beyond the cap receive `503` with `Retry-After`.
- Publish rate: 240 messages per 10 seconds per connection. Excess publishers
  are closed with code `1008`.
- Ping rate: 120 messages per 10 seconds per connection. Subscribe and
  unsubscribe rates: 30 messages per 10 seconds each. Excess control traffic is
  closed with code `1008`.
- Idle sockets are closed with code `1001` and reason `idle timeout` after 90
  seconds without any message. A Durable Object alarm sweeps sockets every 30
  seconds while a room is connected.
- Invalid JSON closes with `1003`; binary messages close with `1003`; oversized
  messages close with `1009`; invalid messages, topics, and rate-limit violations
  close with `1008`.
- A Durable Object alarm is scheduled for 12 hours after the last connection
  activity. If no sockets remain when it fires, the room's registry entry is
  released and the room's storage is deleted. If sockets remain, the alarm is
  rescheduled.
- The Worker does not log signaling payloads, room keys, or per-message data.

### Cloudflare WAF and rate limiting

The Durable Object limits protect a room from a connected client, but the Worker
still benefits from an edge rule that rejects abusive connection attempts before
they create Durable Object work. In the Cloudflare dashboard, add a WAF rate
limiting rule for the Worker route (`/signal/*`) keyed by client IP, for example:

- 20 requests per minute per IP, action **Block** for 10 minutes, or
- 100 requests per minute per IP, action **Managed Challenge**.

Tune the threshold to your expected room size and keep the rule enabled for
`/signal/*`. The WAF rule is complementary; do not remove the Durable Object
limits or rely on WAF alone. Refer to the
[Cloudflare rate limiting rules documentation](https://developers.cloudflare.com/waf/rate-limiting-rules/)
for the current dashboard and API syntax.

## Free-tier limits

Cloudflare's free plan is enough for small rooms, but quotas change. Check the
current [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/)
and Durable Objects limits before relying on specific numbers.

At a high level:

- Workers Free has a daily request limit shared by all Worker traffic.
- SQLite-backed Durable Objects on the free plan include limited storage and
  daily read/write quotas.
- WebSocket messages and upgrades count as Durable Object requests, so a busy
  room consumes quota while connected.
- This implementation uses one Durable Object per room, caps rooms at 32
  connections, rate-limits publishing, and clears idle room storage with alarms.

There is no TURN service in this version. WebRTC connectivity can fail on
networks that block peer-to-peer traffic.

## Security notes

- The room key stays in the URL fragment and never reaches Pages or the Worker.
- y-webrtc derives an encryption key from the room password and encrypts
  signaling payloads. The Worker cannot read them.
- WebRTC media/data uses DTLS; signaling uses TLS (`wss://`).
- Any client that knows a room ID can open a signaling socket for that room, but
  it cannot decrypt payloads without the room key. Treat room links as capability
  URLs and do not post them publicly.
- Do not add payload logging, analytics, or room-key collection to this Worker.
- No secrets are required. If TURN is added later, keep credentials in Wrangler
  secrets, never in source or client bundles.

## Troubleshooting

- **Health check fails**: verify `wrangler deploy`, the custom domain, and DNS.
- **WebSocket 404**: the route pattern must match the actual hostname and path
  `/signal/*`, and the room ID must be 16-128 URL-safe characters.
- **WebSocket 503**: the room has reached 32 connections, or the global room cap
  was reached (retry after the `Retry-After` delay).
- **WebSocket closes with 1001**: the socket was idle for 90 seconds.
- **WebSocket closes with 1008**: invalid topic, invalid message, or a publish,
  ping, subscribe, or unsubscribe rate was exceeded.
- **Signaling works but no peers connect**: direct WebRTC may be blocked by the
  network. TURN is not included.
