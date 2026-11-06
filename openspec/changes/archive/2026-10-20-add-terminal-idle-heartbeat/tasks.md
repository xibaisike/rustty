# Tasks

## 1. Server: deliver the interval and define the opcode

- [x] 1.1 Update the `-P/--ping-interval` help text in `src/config.rs` to describe the client-side idle heartbeat (seconds; 0 disables), and verify `ttyx --help` shows the new wording.
- [x] 1.2 Inject `"pingInterval"` into the `OUT_PREFERENCES` JSON built at the send site in `src/ws.rs` (from `config.ping_interval`, omitted when 0), and verify with a Rust test that the first preferences frame carries the field for a nonzero interval and omits it for 0.
- [x] 1.3 Add `MSG_PING = b'6'` and an explicit no-op `case MSG_PING` to `handle_client_msg` in `src/ws.rs` (no reply, no PTY input, independent of `writable`), extend the wire-prefix uniqueness test to cover it, and verify with `cargo test`.

## 2. Client: heartbeat loop driven by preferences

- [x] 2.1 Add `pingInterval` to the `ClientOptions` type and an `applyPreferences` case in `packages/app/src/components/terminal/xterm/index.ts`; stamp `lastActivityAt` on every client→server send (`sendData`, resize, history, snapshot paths) and on the socket `message` handler, and verify with a vitest case using fake timers: one `b'6'` frame per interval while both directions are silent, none while typing or while output streams, none when the pref is absent or 0.
- [x] 2.2 Arm the interval timer per connection and dispose it through `registerConnection`, re-reading the pref on every `(re)connect`, and verify with a test in the existing reconnect harness style (`__tests__/reconnectScrollback.test.ts`): closing the socket stops beats, reconnecting with a different `pingInterval` re-paces them.

## 3. Integration

- [x] 3.1 Run the server locally and attach a browser terminal, then observe end to end: idle connection emits exactly one 1-byte heartbeat per interval on the wire with no server reply and no PTY input, keystrokes suppress beats, `-P 0` restores today's zero-extra-traffic behavior, and an old-server/new-client pairing never beats (field absent in prefs).

## Workflow follow-up

- Implement via `/opsx-apply` from this change; archive with `/opsx-archive` after review.
