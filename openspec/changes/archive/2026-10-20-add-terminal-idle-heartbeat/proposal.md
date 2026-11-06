# Proposal

## Why

A terminal whose shell is quiet and whose user types nothing emits zero bytes, so any intermediary between browser and server (reverse proxy, NAT, VPN) can reap the idle WebSocket until the connection dies and the client enters its reconnect dance. The server already advertises a `-P/--ping-interval` knob ("WebSocket ping interval in seconds") that no code ever reads — a dead setting ported from ttyd. This gives that knob real meaning.

## What Changes

- The client sends an application-level heartbeat frame over the terminal WebSocket while the connection is idle in **both** directions (no keystrokes, no output) for one interval; traffic in either direction suppresses it.
- The heartbeat interval is driven by the server's existing `ping_interval` config, delivered to clients through the `OUT_PREFERENCES` frame as a new `pingInterval` field. `ping_interval: 0` (or a server that never sends the field) disables the heartbeat entirely.
- The server recognizes the new client heartbeat opcode explicitly and ignores its payload (no response). Acknowledging heartbeats for half-open detection is a deliberate non-goal of this change.
- Non-goals: no half-open/dead-connection detection, no server-initiated protocol-level ping frames, no server-side idle-session reaping.

## Capabilities

### New Capabilities
- `terminal-keepalive`: idle-detection and heartbeat behavior that keeps a live but quiet terminal WebSocket warm, plus the server knob and delivery of that interval to clients.

### Modified Capabilities
<!-- No existing spec's requirements change: terminal-workspace covers workspace
     layout, not connection behavior. -->

## Impact

- `src/config.rs` — `-P/--ping-interval` help text describes the real behavior; field finally consumed.
- `src/ws.rs` — inject `pingInterval` into the preferences frame at connect; add the heartbeat opcode as an explicit no-op case in `handle_client_msg`; extend the wire-prefix uniqueness test.
- `packages/app/src/components/terminal/xterm/index.ts` — new `pingInterval` preferences case; per-connection idle timer and heartbeat send; both-direction activity stamps.
- Compatibility: old server + new client (no `pingInterval` in prefs) and new server + old client (unknown pref falls through harmlessly) keep today's behavior; desktop Tauri builds set `ping_interval: 5` already and need no change.
