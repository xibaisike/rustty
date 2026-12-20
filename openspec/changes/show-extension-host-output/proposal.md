# Proposal

## Why

The dock's Output panel lists nothing an extension host actually writes. The relay's output-channel interception was built for an extension host that reports every write as `MainThreadLogger.$log`, but the node-kind host the app serves writes through its own file logger and never sends those calls: `{ log: true }` channels and the host's own log never register, regular channels register but stay blank, and `console.*` calls are dropped as an unimplemented method. In a live session the host wrote nothing to disk either, so the output is lost entirely.

## What Changes

- Route the node extension host's loggers over the host call protocol so the relay receives `MainThreadLogger.$createLogger` / `$log` for the host log, `{ log: true }` channels, and regular channels. The relay's existing channel handling then carries all three to the editor.
- Answer `MainThreadConsole.$logExtensionHostMessage` in the relay and show extension `console.*` output (every severity) as an "Extension Host Console" channel.
- Verify the panel's gate (a followed editor tab whose serving preset is `vscode`) resolves for a real session, and fix it if it does not.
- Keep the unimplemented-call recording for every other method as it is.

## Capabilities

### New Capabilities

_None._

### Modified Capabilities

- `extension-host`: the host's output service must carry the extension host's own log, log-kind channels, regular channels, and extension console output to the Output panel, rather than only channels that report their writes over the call protocol.

## Impact

- `packages/vscode/server/relay/session.ts` (init data's logs location), `packages/vscode/server/relay/output-channels.ts` and `main-thread.ts` (console handler, channel registration).
- `packages/vscode/server/tests/relay-output-tree.test.mjs` and neighbouring relay tests.
- Possibly `packages/app/src/models/ExtOutputModel.ts` if the panel gate turns out to block a real session.
- No change to the pinned runtime, the Rust bridge, or the panel's UI.
