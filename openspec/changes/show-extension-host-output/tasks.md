# Tasks

## 1. Spike: the logs URI scheme

- [x] 1.1 Change the init data's `logsLocation` in `packages/vscode/server/relay/session.ts` to a ttyx-owned URI scheme, run the app against a real session with rust-analyzer installed, and verify the extension host finishes initializing and the relay receives `MainThreadLogger.$createLogger` for the host log and a `{ log: true }` channel (recorded in the relay's channel map); if directory creation or another consumer rejects the scheme, record the failure and switch to the fallback named in design decision 1 before continuing

## 2. Relay: loggers over the call protocol

- [x] 2.1 Make the relay's logger keying (`loggerKey` / `decodePath` in `packages/vscode/server/relay/`) return a stable, unique key for the ttyx-scheme log addresses, and verify a relay unit test creates distinct channels for the host log and an extension logger with the same file name
- [x] 2.2 Register the extension host's log as a channel named after the host when its `$createLogger` arrives, and verify a relay test asserting the channel's register and append notifications, including content beyond the retention cap producing a set snapshot
- [x] 2.3 Replace the timeout error tail's file read in `session.ts` with the relay's retained host-log channel buffer, and verify the existing timeout test's error reason still carries the tail text without a log file on disk

## 3. Relay: extension console output

- [x] 3.1 Handle `MainThreadConsole.$logExtensionHostMessage` in `packages/vscode/server/relay/`: register an "Extension Host Console" channel when the main thread is created and append `[Extension Host]`-prefixed lines for every severity, and verify a relay test logs through `console.log` and `console.error` levels and sees both lines in the channel in order
- [x] 3.2 Cover the argument shapes the extension host sends (non-string first argument, multi-argument calls, oversized output marker) in the console handler, and verify the unimplemented-call set no longer records `MainThreadConsole.$logExtensionHostMessage`

## 4. Panel gate

- [ ] 4.1 With the app running, an editor tab open on a file an installed extension claims, and the Output panel opened, verify the panel lists the "Extension Host", "Extension Host Console", and rust-analyzer's log channel; if it lists nothing, add a failing test for the failing step in `ExtOutputModel.derive()` (followed editor, serving preset, session channels) and fix the model or catalog it names
- [ ] 4.2 Verify closing every editor tab leaves the panel empty with no console error, matching the "No followed editor" scenario

## 5. Integration check

- [x] 5.1 Run the relay test suite (`packages/vscode/server/tests`) and the app's output model tests, and verify they pass with no unimplemented-call record for any logger or console method
