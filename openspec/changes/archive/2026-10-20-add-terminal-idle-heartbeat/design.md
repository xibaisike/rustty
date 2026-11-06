# Design

## Context

The terminal WebSocket handler (`src/ws.rs`) is a two-branch `tokio::select!` loop with no timers; a silent session and idle user produce zero bytes in either direction. `Config::ping_interval` (`-P`, default 5, `src/config.rs:97`) is declared and constructed (including `src-tauri/src/main.rs:38`) but never read anywhere. On the client, `Terminal` (`packages/app/src/components/terminal/xterm/index.ts`) already has per-connection listener plumbing (`initListeners` re-runs on every socket open; `registerConnection` collects disposables torn down via `disposeConnectionListeners` on close) and a preferences pipeline (`OUT_PREFERENCES` frame → `applyPreferences`, re-delivered on each connect). `handle_client_msg` silently ignores unknown leading bytes (`_ => {}`), so new client opcodes are tolerated by today's server. See proposal.md for motivation and the specs for the behavior contract.

## Goals / Non-Goals

**Goals:**
- One knob (`ping_interval`) controls the feature end to end; 0 or absence disables it.
- No new handshake, no capability negotiation message, no protocol version bump.
- Old↔new client/server combinations in every pairing behave exactly as today unless the new server injects the interval.

**Non-Goals:**
- Out of scope per proposal: half-open detection/ack, server-initiated protocol pings, idle session reaping.
- No change to the three client modes (Legacy/Lazy/CellDiff); the heartbeat is mode-agnostic and never touches the replay or diff paths.

## Decisions

**D1 — Client-sent application-level frames, not server protocol pings.**
The user chooses to have the *client* beat. Browsers cannot send WebSocket protocol-level pings from JS, so the heartbeat is an app-level single-byte frame. Alternative considered: server sends protocol `Ping` every `ping_interval` and browsers auto-pong at the network layer — bulletproof against background-tab timer throttling, but rejected in favor of client-driven keep-alive; the server loop also keeps its current no-timer shape. Consequence: heartbeat reliability in a fully backgrounded browser tab is bounded by JS timer throttling (Chrome ~1/min, Safari may suspend); acceptable because the primary scenario is an idle-but-foreground terminal.

**D2 — Reuse `ping_interval` as the knob *and* the implicit capability signal.**
The server injects `"pingInterval": <secs>` into the JSON of the existing `OUT_PREFERENCES` frame at `ws.rs:99` (merged at the send site, not inside `prefs_json()`, which stays a pure `--client-option` map). Only a new server ever injects the field, so its presence is the exact switch: new client + old server ⇒ no heartbeat, no flapping. `ping_interval: 0` omits or zeroes the field ⇒ disabled, matching ttyd's "0 means no ping" convention. Alternative considered: a new `--client-option` key; rejected because it duplicates an existing dead knob that promises exactly this behavior, and this finally gives `-P` meaning. The `-P` help text is updated to describe client-side idle heartbeats.

**D3 — One opcode, no response.**
New client→server opcode `MSG_PING = b'6'` (client opcodes `0`–`5` and `{` are taken; `{` is the handshake JSON). The server adds an explicit `case MSG_PING => {}` before the `_ => {}` arm — semantically a no-op, recorded to document the protocol and covered by the existing prefix-uniqueness test in `ws.rs`. Not counted as PTY input; accepted regardless of `writable`. Alternative considered: rely on the catch-all ignore and send no server change at all; rejected for protocol clarity, and trivial cost.

**D4 — Idle = silence in both directions; single timer pacing.**
`lastActivityAt` is stamped by every client→server send (`sendData` and the resize/history/snapshot paths) and by the socket `message` handler. A per-connection `setInterval` at `pingInterval` seconds sends one heartbeat per tick only if the connection has been silent since the previous tick. One knob serves as both idle threshold and cadence; the original "1 minute before the first beat" framing is dropped because a ≤1-byte frame per interval is negligible and a wider margin beats proxy timeouts. The timer is registered through `registerConnection` so it is disposed on close and re-armed from fresh preferences on each `(re)connect` (D2's delivery already re-fires per connect). Alternative considered: `setTimeout` chains; rejected for simplicity — the tick's silence check already suppresses beats during traffic, and throttling jitter affects both schemes equally.

## Risks / Trade-offs

- [Background-tab timer throttling weakens keep-alive exactly when nobody is looking] → Accepted for D1's reason; a server-driven protocol ping can be layered later without changing the specs' observable behavior contract (interval delivery, opcode).
- [Half-open sockets keep beating into a black hole; user sees a frozen "connected" terminal until a keystroke triggers failure] → Explicit non-goal (ack decision made and recorded in proposal); the heartbeat send path may still surface a real TCP error/Close event on RST, reusing the existing reconnect flow.
- [A very busy server could delay the pong-free heartbeat's arrival at intermediaries behind output bursts] → Idle gating already prevents redundant beats during bursts; heartbeat is additive traffic, never replaces real frames.
- [Old client sets unknown pref into `terminal.options.pingInterval`] → Verified harmless: `applyPreferences` default arm writes it, xterm ignores unknown options (index.ts:1173).

## Migration Plan

Pure addition; no data or protocol migration. Rollback = revert commits: old servers never inject the field, so new clients silently disable the feature; removing the injection restores prior traffic shape. Desktop builds need no change (already pass `ping_interval: 5`); set `-P 0` to opt out in environments where beats are unwanted.
