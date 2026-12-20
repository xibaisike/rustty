# Design

## Context

See proposal.md for the motivation. The pieces that shape the approach:

- The relay already mirrors output channels: `packages/vscode/server/relay/output-channels.ts` keys loggers by log-file path, turns `MainThreadLogger.$createLogger` with an id into a channel, appends `$log` text, and pushes `ttyx/outputChannel/*` to the editor through the existing bridge. Its unit tests drive a fake extension host that sends those calls.
- The shipped node-kind extension host does not send them. Its logger service returns a file logger for any `file:` URI and only falls back to the protocol `Logger` (which sends `$createLogger` / `$log`) for other schemes. Both the host's own log address and the output channels' directory derive from the init data's `logsLocation`.
- Extension `console.*` calls travel as `MainThreadConsole.$logExtensionHostMessage` independently of the logger service; the relay has no handler and records the method as unimplemented.
- A live session wrote no log files at all, so there is nothing on disk to read back from.

## Goals / Non-Goals

**Goals:**

- Every output channel kind, the extension host's log, and extension console output reach the Output panel over the host call protocol.
- Reuse the relay's existing channel handling and the bridge unchanged.

**Non-Goals:**

- Changes to the pinned runtime, the Rust bridge, or the panel UI.
- Surfacing the launcher's or relay's own stderr.
- The opt-in browser-kind extension host, whose logger service drops logs by design.

## Decisions

### 1. Address the logs with a non-`file` scheme so loggers use the protocol

The relay sends `logsLocation` in the init data with a ttyx-owned URI scheme instead of a `file:` URI. The extension host's logger service then takes its fallback branch for every logger: the host log, `{ log: true }` channels, and regular channels all go through `$createLogger` / `$log`, which the relay already handles.

Alternatives considered:

- *Tail the log files from the relay* (what VS Code's workbench does): rejected because the live session produced no files, so the source is unreliable, and it adds a watcher and offset tracking on top of the existing protocol path.
- *Patch the pinned runtime's logger service*: rejected because it widens drift from the shipped identifier table and bundles for one branch.

The spike (first task) confirms the consumers of the logs URI tolerate the scheme: the extension host creates directories under it through the filesystem service before opening a channel, and the relay's path decoding must return a stable key for it. If a consumer requires `file:`, the fallback is to keep `file:` and have the relay register the host-log channel itself and intercept writes at the logger service boundary, which is the tail-free variant of this decision.

### 2. Console output gets its own channel, fed by a new relay handler

The relay answers `MainThreadConsole.$logExtensionHostMessage` by appending the formatted arguments to a synthetic "Extension Host Console" channel it registers when the session's main thread is created. All severities are forwarded; ttyx has no renderer console where the production rule (errors only) would send the rest. Lines are prefixed `[Extension Host]` like VS Code's own forwarder, and arguments are rendered from the stringified array the extension host already sends.

Alternative: merge console lines into the extension host's log channel as VS Code does. Deferred because the user asked for a separate tab; with every write now arriving over one protocol connection the ordering concern that motivated the split no longer applies, so merging later is a one-line change if wanted.

### 3. The panel gate is verified, not assumed

`ExtOutputModel` lists channels only for a followed editor tab whose serving preset is `vscode`. A task opens a real session with an extension that creates a channel and checks the panel. If the gate fails, the fix goes in the catalog or model that resolves the serving preset, not in the panel.

### 4. The error tail reads from the relay's channel buffer

With no file logger, `remoteexthost.log` is no longer written, and the relay's timeout error tail cannot read it. The tail is taken from the relay's retained buffer of the host-log channel instead, which keeps the same bounded error text in the failure reason.

## Risks / Trade-offs

- [A logs-URI consumer requires the `file` scheme] → The spike runs first and the fallback in decision 1 is already named.
- [The relay's channel keying collides for the host log and a same-named extension logger] → Keys stay the decoded path, which remains unique per logger address.
- [Console output from a chatty extension floods the bridge] → Console lines share the per-channel retention cap the relay applies before pushing; appends are already coalesced per call.
- [Log-level output is now visible where it was previously dropped] → The host log channel follows the init data's log level, which stays at Info unless changed.
