# @ttyx/extension-host

The browser side of ttyx's VS Code extension host: it answers the
`MainThread*` calls the shipped runtime (`@rustty/vscode-server-worker-<platform>-<arch>`) makes,
for both the web-worker and the node extension-host kinds.

## The service table

`src/services/main-thread-methods.ts` is generated, not hand-written. It maps
every `MainThread*` service the pinned runtime's bundles call to the `$methods`
they call on it, and declares each method `value` when some call site uses the
result and `void` when every call site discards it: 479 methods across 79
services, 181 of them value-returning.

Regenerate it from the two shipped bundles after a runtime bump:

```
node scripts/extract-main-thread-methods.mjs --write \
  ../vscode/node_modules/@rustty/vscode-server-worker-linux-x64/out/vs/workbench/api/worker/extensionHostWorkerMain.js \
  ../vscode/node_modules/@rustty/vscode-server-worker-linux-x64/out/vs/workbench/api/node/extensionHostProcess.js
```

The numeric identifiers those services resolve through come from
`@ttyx/vscode-protocol`, whose order is guarded against both bundles by
`packages/vscode/server/tests/nids.test.mjs`.

`ServiceRegistry` resolves each call by identifier and method, in this order:

1. a handler registered through `implement()` — the call is implemented;
2. a method the table declares with no handler — unsupported, carrying the
   declared kind;
3. anything else — a method the table does not declare, or an identifier the
   host does not know — drift.

A service the bundles expose no method for has no table entry, so a call it
has no handler for resolves as drift. Every entry carries an `owner`, `browser`
for all of them in this change; the field exists so a later change can move a
service to the server without touching the call protocol.

## Unsupported-call policy

| call                          | answer                                                        | recorded as |
| ----------------------------- | ------------------------------------------------------------- | ----------- |
| implemented                   | the handler's result, in the protocol's reply kind             | —           |
| declared `value`, no handler  | error reply: `<Service>.<method> is not implemented by the ttyx extension host` | unsupported |
| declared `void`, no handler   | the protocol's empty reply                                     | unsupported |
| drift                         | the same error reply, naming the service or `nid <n>`          | drift       |

A value-returning call the host does not implement fails rather than resolving
empty, so the extension observes the rejection. A void call is answered empty
because a rejection would surface as an unhandled rejection inside the
extension host. Drift is rejected as well: the host cannot know a method it has
never seen returns nothing, and an empty success would hide the runtime change
that introduced it.

`UnimplementedCalls` keeps the two apart — `unsupported()` for known methods,
`drift()` for never-seen ones, whose entries carry `kind: null` — and counts
repeats per service and method. `tests/unsupported.test.ts` asserts every row of
the table over the wire.

## Implemented services

A session implements a service by handing `ServiceRegistry.implement()` the
handlers the matching factory returns. `tests/readme-services.test.ts` reads the
table below and asserts it against `MAIN_THREAD_METHODS` and against the
handlers those factories return, so neither the document nor a factory can
drift from the other unnoticed.

| service | implemented | left to the unsupported policy |
| ------- | ----------- | ------------------------------ |
| `MainThreadDocuments` | `$tryOpenDocument`, `$trySaveDocument` | `$tryCreateDocument` |
| `MainThreadBulkEdits` | `$tryApplyWorkspaceEdit` | `$tryApplyWorkspaceEditSequence` |
| `MainThreadTextEditors` | `$tryShowTextDocument`, `$tryShowEditor`, `$tryHideEditor`, `$tryApplyEdits`, `$trySetSelections`, `$tryRevealRange`, `$trySetOptions`, `$trySetDecorations`, `$trySetDecorationsFast`, `$getDiffInformation`, `$registerTextEditorDecorationType`, `$removeTextEditorDecorationType` | `$tryInsertSnippet` |
| `MainThreadClipboard` | `$readText`, `$writeText` | — |
| `MainThreadCommands` | `$registerCommand`, `$unregisterCommand`, `$getCommands`, `$fireCommandActivationEvent`, `$executeCommand` | — |
| `MainThreadConfiguration` | `$updateConfigurationOption`, `$removeConfigurationOption` | — |
| `MainThreadFileSystem` | `$stat`, `$readdir`, `$readFile`, `$writeFile`, `$mkdir`, `$delete`, `$ensureActivation` | `$copy`, `$rename`, `$registerFileSystemProvider`, `$onFileSystemChange`, `$unregisterProvider` |
| `MainThreadOutputService` | `$register`, `$update`, `$reveal`, `$close`, `$dispose` | — |
| `MainThreadEditorTabs` | `$closeTab`, `$closeGroup` | — |
| `MainThreadStatusBar` | `$setEntry`, `$disposeEntry` | — |
| `MainThreadStorage` | `$initializeExtensionStorage`, `$setValue` | `$registerExtensionStorageKeysToSync` |
| `MainThreadMessageService` | `$showMessage` | — |
| `MainThreadQuickOpen` | `$show`, `$setItems`, `$setError`, `$input` | `$createOrUpdate`, `$dispose` |
| `MainThreadWindow` | `$getInitialState` | `$asExternalUri`, `$openUri` |
| `MainThreadWorkspace` | `$checkExists` | `$getWorkspaceFolderLocations`, `$isResourceTrusted`, `$loadCertificates`, `$lookupAuthorization`, `$lookupKerberosAuthorization`, `$registerCanonicalUriProvider`, `$registerEditSessionIdentityProvider`, `$requestResourceTrust`, `$requestWorkspaceTrust`, `$resolveDecoding`, `$resolveEncoding`, `$resolveProxy`, `$save`, `$saveAll`, `$startFileSearch`, `$startTextSearch`, `$unregisterCanonicalUriProvider`, `$unregisterEditSessionIdentityProvider`, `$updateWorkspaceFolders`, `$validateDetectedEncoding` |
| `MainThreadLogger` | `$createLogger` | `$deregisterLogger`, `$flush`, `$log`, `$registerLogger`, `$setVisibility` |
| `MainThreadExtensionService` | `$asBrowserUri`, `$setPerformanceMarks` | `$acquireExtensionLock`, `$activateExtension`, `$getExtension`, `$onDidActivateExtension`, `$onExtensionActivationError`, `$onExtensionRuntimeError`, `$onWillActivateExtension`, `$releaseExtensionLock` |

A method in the third column is answered by the policy above: it rejects when
the table declares it `value`, and answers empty when the table declares it
`void`. Every other service in the table has no handler at all, and a session
that wires fewer services than this table names answers the rest the same way —
the registry resolves only what it was given.

Three implemented methods answer nothing at all, because the extension host
awaits them without a catch and a rejection destabilizes it:

- **`MainThreadWindow.$getInitialState`** answers the state the runtime's own
  `ExtHostWindow` starts from — focused and active — because the extension host
  destructures the answer in its constructor.
- **`MainThreadLogger.$createLogger`** resolves and drops the lines the
  extension host buffered, because a rejection leaves its logger buffering
  forever; ttyx keeps no extension-host log files.
- **`MainThreadFileSystem.$ensureActivation`** resolves, because ttyx
  registers no file-system provider and performs every call itself, while a
  rejection fails whatever the extension was doing with the file system.

What the implemented services leave out:

- **Snippets.** Inserting a snippet is not implemented, so `$tryInsertSnippet`
  rejects rather than editing a document ttyx cannot expand.
- **Workspace edits.** `$tryApplyWorkspaceEdit` applies the text edits of a
  workspace edit to the documents they name, opening a document no editor shows
  yet. The file operations of a workspace edit — creating, deleting or renaming
  a file — are not performed: the text edits of such a call are applied, and the
  call answers with whether they were.
- **Context keys.** A context key an extension sets is recorded per session and
  read when a contributed keybinding's `when` clause is resolved, beside the
  keys the app reports for the surface the key was pressed in.
- **Editor actions.** The editor actions of the app's mounted editors are not
  listed as commands: the command port is asked about them by name, because
  they depend on what is mounted and change with it. An extension that runs
  `editor.action.wordHighlight.trigger` therefore reaches the editor the user
  has open instead of failing as an unknown command.
- **File-system providers, copy and rename.** Every call is performed by ttyx's
  own file access, confined to the workspace folder the host was initialized
  with; a URI outside it is refused with `NoPermissions`.
- **Workspace search, save and trust.** `$checkExists` is the only workspace
  call ttyx answers: whether a `workspaceContains:` glob activation event's
  patterns match a file in the folders the host was initialized with, which a
  folder outside them cannot contribute to.
- **Output content.** A channel's content never travels through
  `MainThreadOutputService` — the extension host writes it to the channel's own
  file through `MainThreadFileSystem`, which confines it to the workspace
  folder, so `initData.logsLocation` has to name a path inside that folder.
- **Per-tab events.** The tab service pushes the whole model whenever ttyx's
  tabs change, which the runtime reconciles by identifier; that push fires
  `onDidChangeTabGroups` only, so an extension watching `onDidChangeTabs` sees
  nothing. A tab is reported as a text document or as a terminal — ttyx has no
  diff or notebook tabs.
- **Synced storage and quick-pick sessions.** ttyx keeps no synced storage to
  register keys with, and no quick-pick session widgets; both are void calls,
  so both answer empty.

## The keys an extension takes

`createKeyboard()` reads the `contributes.keybindings` of the descriptions a
session was initialized with and resolves a key press against them, over the
context keys the app reports for the surface plus the keys the extension host
recorded. Resolution is synchronous — an editor has to know before the key
reaches it whether the host takes the key — while running the command is not,
so the caller keeps the keys in the order they were pressed.

`src/keyboard/keys.ts` reads a keybinding's chords and `src/keyboard/when.ts`
reads its `when` clause the way the runtime's own scanner and parser do: a
comparison's right side is a literal rather than another key, the right side of
`in` names a key, a value is quoted with single quotes and taken raw, and a
clause that cannot be read never holds. A key no keybinding takes is left to
the caller, which types it through the `type` command when an extension
registered one.
