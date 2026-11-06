# `/ws/agent` wire protocol (v0)

The agent-run byte pipe: verbatim stdout replay + live streaming for runs
created through `POST /api/agent/runs`. Server implementation:
[`ws.rs`](./ws.rs); run/log semantics: [`spawn.rs`](./spawn.rs); HTTP
lifecycle: [`routes.rs`](./routes.rs).

Design invariants (OpenSpec change `add-agent-notebook-mvp`, design D3/D5):

- **Verbatim bytes.** The server never parses, reframes, wraps, or alters
  stream bytes. What the engine writes to stdout is what you receive —
  including `\r\n` if an engine ever emits it. Normalization (`\r` strip,
  NDJSON parse, contract mapping) happens ONLY in the client adapter.
- **Exactly-once replay.** The server-side run log is append-only and is the
  single source of bytes. A client reattaches with the byte length of its
  *persisted* sidecar (`since_bytes`) and receives `log[since_bytes..]` plus
  the live tail with no gaps and no duplicates — no event ids, no dedup.
- **Watcher-independence.** Runs execute regardless of attachments;
  disconnecting (or never attaching) never pauses or kills a run.

## Endpoint & authentication

`GET {basePath}/ws/agent` — WebSocket upgrade, no subprotocol.

Two auth layers, mirroring the main terminal WS:

1. **Route level** — the upgrade request passes the server's shared auth
   middleware. With `--credential user:pass` configured, the HTTP upgrade
   request itself must carry `Authorization: Basic <base64(user:pass)>`
   (browsers cannot set WS headers natively — same constraint as the main
   `/ws`; deployments fronted by the ttyx app use the same token fetched
   from `GET {basePath}/token`). Without a credential the middleware passes.
2. **Message level** — when a credential is configured, the attach message
   must additionally carry `"AuthToken": "<base64(user:pass)>"` (the exact
   string `GET {basePath}/token` returns). Mismatch → `auth_failed` error
   frame + close, before any run lookup.

Unauthenticated requests are rejected without spawning or attaching anything.

## Attach handshake (client → server)

The client sends **exactly one** message after connecting — JSON, as a Text
frame (a Binary frame with the same JSON also works). All later client
messages are ignored; protocol-level pings are answered automatically.

```json
{
  "runId": "run-1931ab3c4d2-0",
  "since_bytes": 1042,
  "AuthToken": "dXNlcjpwYXNz"
}
```

| field         | required | meaning                                                        |
|---------------|----------|----------------------------------------------------------------|
| `runId`       | yes      | id from `POST /api/agent/runs` (aliases: `run_id`)             |
| `since_bytes` | no (default `0`) | count of stdout log bytes the client has ALREADY **persisted** — i.e. its raw sidecar byte length, NOT the bytes it remembers rendering (aliases: `sinceBytes`) |
| `AuthToken`   | only with `--credential` | basic-auth token (aliases: `auth_token`, `authToken`) |

## Server → client frames

Every server frame is a **Binary** WebSocket message whose **first byte is a
tag** (same 1-byte-tagged convention as the main terminal WS, own tag
namespace). Payload = the remaining bytes.

| tag | byte | payload | when |
|-----|------|---------|------|
| ack     | `A` (0x41) | JSON, see below | always first, once per attach |
| stdout  | `O` (0x4F) | raw stdout bytes | replay + live, in log order |
| stderr  | `E` (0x45) | raw stderr bytes | live only (see below) |
| exit    | `X` (0x58) | JSON `{"code": <int\|null>, "signal": <int\|null>}` | final data frame; socket closes (code 1000) right after |
| error   | `!` (0x21) | JSON `{"error": <code>, "message": <text>}` | attach rejected; socket closes (code 1008, reason = error code) right after |

Ack payload:

```json
{
  "runId": "run-1931ab3c4d2-0",
  "logLen": 5120,
  "state": "running",
  "replayBytes": 4078
}
```

- `logLen` — server log length at attach time (bytes `0..logLen` exist).
- `state` — `"running"` or `"exited"`.
- `replayBytes` — `logLen - since_bytes`; exactly this many `O` bytes are
  replayed before live streaming continues. (Total `O` bytes over the whole
  attachment equal `finalLogLen - since_bytes`.)

Notes for consumers:

- Replay and live stdout frames are **indistinguishable by design** — both
  are plain `O` chunks (≤ 32 KiB each). Append every payload to the sidecar
  verbatim; your persisted length after any point is exactly the resume
  point for the next attach.
- **stderr is live-only**: it is not persisted server-side, so history from
  before this attachment is unavailable. Treat `E` frames as diagnostics;
  never mix them into the sidecar (stdout stays parseable — spec "Stderr
  separated").
- Exit semantics: normal engine exit → `code` set (e.g. `0`), `signal` null.
  Signal death — including `DELETE /api/agent/runs/:id` (SIGKILL) — →
  `code` null, `signal` set (e.g. `9`). Both null only on an unreapable
  child (treat as unknown-terminated).
- An attach to an already-exited run is valid: ack → replay → immediate
  exit frame. That is the normal post-reload path.

## Error cases (all: `!` frame, then close 1008)

| `error`           | cause |
|-------------------|-------|
| `bad_attach`      | first message is not valid attach JSON (e.g. missing `runId`) |
| `auth_failed`     | credential configured and `AuthToken` missing/wrong |
| `unknown_run`     | `runId` not in this server process's registry — includes every id issued before a server restart (the registry starts empty; mark such cells "interrupted") |
| `invalid_offset`  | `since_bytes > logLen` — client persisted more than the server ever produced (corrupt sidecar or wrong run); re-check via `GET /api/agent/runs/:id` (`logLen`) |
| `log_error`       | server failed to open the run's log file (internal) |

`since_bytes == logLen` is **not** an error: it attaches live-only (spec:
"An offset equal to the log length SHALL attach live-only").

## Reconnect recipe (client side)

1. Persist every received `O` payload into the run's sidecar verbatim
   (bounded-debounce flush is safe: unpersisted tail is simply re-sent).
2. On drop/reload: `GET /api/agent/runs/:id` → if `404 run_not_found`, the
   server restarted: mark the cell interrupted (keep `sessionId` for
   resume); otherwise attach with `since_bytes = persistedSidecarByteLength`.
3. Consume ack → `O` frames → until `X`; then finalize.

The server guarantees the byte union of consecutive attachments equals
`log[0..finalLogLen]` exactly once, provided each attach passes the true
persisted length (design D5 exactly-once rule).

## Relation to the HTTP API

- `POST /api/agent/runs` `{engine, cwd, prompt, sessionId?}` → `201`
  `{id, engine, state, exitCode, exitSignal, createdAt, cwd, logLen}`.
- `GET /api/agent/runs` → `{runs: [<report>...]}` (id/engine/state/exitCode).
- `GET /api/agent/runs/:id` → report incl. `logLen` (offset validation).
- `DELETE /api/agent/runs/:id` → terminates the child (process-group
  SIGKILL), responds with the exit report; attached watchers receive the `X`
  frame (signal 9). Idempotent; the run stays listed as `exited` and its log
  stays replayable (no auto-GC in MVP).
- `GET /api/agent/engines` → `{engines: [{name, cmd, args, promptVia,
  resumeFlag, envNames}]}` — never env values; secrets resolve server-side
  only.
