# SourisBoard signaling Worker

Cloudflare Worker and Durable Object service for SourisBoard rooms. It exposes
an encrypted Yjs relay (`/sync/:roomId`) and the legacy `y-webrtc` signaling
protocol (`/signal/:roomId`), and is designed to run on Cloudflare's free plan
with SQLite-backed Durable Objects.

The static share page lives in `share/` and is served by this Worker through
Workers Assets. In production everything shares one hostname:

- `https://sourisboard.souriscg.dev/r/<roomId>#<roomKey>`: Workers Assets (SPA)
- `wss://sourisboard.souriscg.dev/sync/<roomId>`: encrypted collaboration relay
- `wss://sourisboard.souriscg.dev/signal/<roomId>`: legacy y-webrtc signaling

## Files

| Path                    | Purpose                                                          |
| ----------------------- | ---------------------------------------------------------------- |
| `src/index.ts`          | Worker routes, room hashing, relay, signal, and registry objects |
| `src/protocol.ts`       | Pure protocol parsing, topic validation, fan-out, rate limits    |
| `test/protocol.test.ts` | Unit tests that do not need Miniflare                            |
| `wrangler.toml`         | Worker, Assets binding, Durable Object migrations, custom domain |

## Install

The worker is part of the root pnpm workspace. Install dependencies from the
repository root with `pnpm install`; build the share page before deploying the
Worker.

## Local development

```bash
pnpm --dir infra/cloudflare dev
```

`wrangler dev` starts a local Worker on `http://127.0.0.1:8787` by default. The
share page's Vite config proxies `/sync` and `/signal` (including WebSocket
upgrades) to that address, so the browser stays same-origin during development.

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

Build the share page first, then deploy the Worker:

```bash
pnpm --dir share build
pnpm --dir infra/cloudflare exec wrangler login
pnpm --dir infra/cloudflare exec wrangler deploy
```

The Worker config uploads `share/dist` as Workers Assets and declares the custom
domain `sourisboard.souriscg.dev` in `wrangler.toml`:

- `/` and `/r/*`: Workers Assets with `not_found_handling = "single-page-application"`.
- `/sync/*`: encrypted Yjs relay backed by the `SyncRoom` Durable Object.
- `/signal/*`: legacy y-webrtc signaling.
- `/healthz`: health check.

No separate Pages project is needed. `share/public/_headers` supplies the CSP and
security headers. Do not change an existing migration tag after deployment; add a
new migration for future changes.

### Health check

```bash
curl https://sourisboard.souriscg.dev/healthz
```

Expected response:

```json
{ "ok": true, "service": "sourisboard-signal" }
```

## Relay protocol

```text
GET /sync/:roomId
Upgrade: websocket
```

- Clients send binary frames containing only AES-GCM ciphertext. The Worker
  broadcasts each frame to every other socket in the room and never inspects,
  stores, decrypts, or logs payload bytes.
- Maximum connections per room: 32.
- Maximum frame size: 256 KiB. Larger frames close with code `1009`.
- Per-socket message rate: 30 messages per second. Excess traffic closes with
  code `1008`.
- Sockets idle for 90 seconds are closed with code `1001`; the Durable Object
  alarm sweeps idle sockets every 30 seconds.
- `SyncRoom` uses hibernatable WebSockets and stores only `roomId`/expiry
  metadata. There is no document or payload persistence.
- The room registry cap is shared with signaling, so `/rooms` reservation and
  the global room limit still apply.

## Legacy signaling protocol

The Worker also exposes:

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
- Relay clients derive an AES-GCM key from the room key with PBKDF2 and encrypt
  every frame. The Worker sees only ciphertext and a room ID.
- y-webrtc, if used, derives an encryption key from the room password and
  encrypts signaling payloads. The Worker cannot read them.
- WebRTC media/data uses DTLS; signaling uses TLS (`wss://`).
- Any client that knows a room ID can open a signaling socket for that room, but
  it cannot decrypt payloads without the room key. Treat room links as capability
  URLs and do not post them publicly.
- Do not add payload logging, analytics, or room-key collection to this Worker.
- No secrets are required. If TURN is added later, keep credentials in Wrangler
  secrets, never in source or client bundles.

## Troubleshooting

- **Health check fails**: verify `wrangler deploy`, the custom domain, and DNS.
- **WebSocket 404**: use `/sync/<roomId>` or `/signal/<roomId>` with a 16-128
  character URL-safe room ID.
- **WebSocket 503**: the room has reached 32 connections, the global room cap
  was reached, or the relay binding is missing. Retry after `Retry-After`.
- **WebSocket closes with 1001**: the socket was idle for 90 seconds.
- **WebSocket closes with 1008**: the per-second relay rate, an invalid topic,
  an invalid message, or a control-message rate was exceeded.
- **Relay connects but no peers appear**: confirm everyone joined with the same
  room link and that both clients derive the same room key.
