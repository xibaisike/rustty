# @ttyx/vscode/browser

The app's extension hosts: one scan of the installed extensions, split by the
kind each extension resolves to, and one session per kind that has extensions.
The app imports it as `@ttyx/vscode/browser` and owns every port and transport
it runs on — this module holds no ttyx state of its own beyond the sessions it
starts.

## Inputs

`createExtensionHostBootstrap(options)` takes everything the hosts need:

| input | what it is |
| ----- | ---------- |
| `isEnabled()` | the server's opt-in, read at every bootstrap |
| `scanUrl` | `{base}/api/vscode/scan-extensions` |
| `fileRootUrl` | `{base}/api/files/root` |
| `transports` | `{ worker(): WorkerLike, node(): NodeSocketLike \| Promise<NodeSocketLike> }`, one transport per session |
| `createPorts(folders)` | the ports both hosts share, minted for the folders the hosts serve |
| `createConfiguration({ folders, scan })` | `{ store, dispose? }`, the configuration both hosts answer from, minted for the folders they serve |
| `browserUri` | `{ basePath, origin, extensionsRoot?, builtinRoot? }`, which `$asBrowserUri` rewrites extension URIs with; the roots are the server's extensions directory and the runtime package's built-in extensions directory, which an absolute extension path is addressed relative to |
| `roots` | `{ extensionsRoot?, builtinRoot? }`, the roots the scan addresses its extensions under; a kind that loads an extension's code from the disk resolves the scan's root markers through them |
| `selectHosted?(scan)` | `{ worker?, node? }`, the descriptions each kind's host is initialized with; a kind the selection leaves out starts nothing. Absent, the partition decides |
| `application` | `{ appName, appHost, appLanguage, appUriScheme, version }` |
| `log?` | one line per session that ends, per kind that fails, per pipe mismatch |

`createPorts` and `createConfiguration` are factories rather than values because
both are minted against the folder the hosts serve, which is only known once the
scan's authority and the file root have been read. ttyx persists its
configuration layers per workspace root, so the store is minted for that root and
released — `dispose()` — when the sessions end or a bootstrap replaces them.
`createPorts` answers with:

| port | what the hosts do with it |
| ---- | ------------------------- |
| `editor` | the documents and editors an extension sees; confined to the folders before a host reads it |
| `editorTabs` | the tab groups an extension sees and closes |
| `fileSystem` | ttyx's own file access, named by workspace-relative paths |
| `clipboard` | the user's clipboard, as text |
| `storage` | the values an extension keeps between sessions |
| `window` | what the user answers a message, a quick pick or an input box with |
| `statusBar` | the entries an extension shows and takes away |
| `output` | the channels an extension creates |
| `commands` | the commands ttyx implements itself |

The worker transport is the bundle's `Worker`; the node transport is the
authenticated WebSocket the server-side pipe forwards a leg over. The node
socket is resolved through a promise so a caller can open the leg before the
host attaches to it.

## The scan and the partition

`fetchExtensionScan(scanUrl)` reads `{ authority, extensions }` from ttyx's scan
route, which proxies the launcher's own scan of the running runtime and reduces
it to the authority and the descriptions: the runtime's environment data
describes the server's own paths, which a client has no use for.
`operatorInstalled(scan)` then leaves out the runtime's built-in
extensions (`isBuiltin`, `isUserBuiltin`): their code lives in the runtime
package, beside the extensions directory, so no kind could load it. The
bootstrap reduces the scan once, before partitioning, so one
scan is the source of truth: it initializes every host and is what the settings
dialog renders.

`partitionExtensions(scan)` splits it through `resolveHostKind` with **no
override** — the sides an extension declares in `extensionKind` decide the kind,
in the order it declares them, and a kind is only usable when the extension
ships the entry point that kind's runtime loads (`browser` for the worker,
`main` for the node). An extension that resolves to no kind is left out of every
host and reported in `partition.unhosted` with the reason.

`hostedKinds(partition)` is what the bootstrap starts by default: a kind with no
resolved extension starts nothing — no worker is created and no socket is
opened.

A caller that hosts only part of the scan passes `selectHosted(scan)` instead:
each kind it names is initialized with the descriptions it returns for that
kind, and a kind it leaves out starts nothing. The partition is published
either way, so the dialog still describes every installed extension. ttyx's app
hosts the browser kind alone: it answers with the descriptions that ship a
`browser` entry point as the worker kind's list, and no node kind at all.

A node leg announces its own scan before the leg's bytes. The bootstrap compares
that pipe scan's authority with the fetched one, records every difference in
`state.mismatches`, and keeps the fetched values: the session is initialized
from the fetched scan either way.

## The folder the hosts serve

`fetchFileRoot(fileRootUrl)` reads ttyx's canonical file root, and
`authorFolders(authority, [{ path }])` authors it as the one workspace folder a
host is initialized with, under the scan's authority and with the root's real
path. `confineEditorPort` then narrows the editor port to that folder: a
document whose URI names no path inside it is never announced, its changes are
never reported, and an editor showing one is never reported as active.

The list is authored from one folder today; further roots are supplied by
handing `authorFolders` more entries.

## Lifecycle

```
  bootstrap()                     end(reason)
      |                                |
      v                                v
  end every session  ---------->  every session ends
      |
      v
  fetch the scan ---- failed ---->  unavailable = the reason, nothing runs
      |
      v
  keep the operator-installed; partition; publish
  (the dialog reads it whether or not the opt-in is on)
      |
      +-- opt-in off, or no kind has extensions --> nothing starts
      |
      v
  fetch the file root, mint the ports and the configuration,
  start one session per kind
      |
      v
  publish: running, failures, mismatches
```

- `bootstrap()` ends every running session and releases the configuration before
  it scans again, so no session survives a bootstrap — a re-sync is a bootstrap.
- `end(reason)` ends every running session and releases the configuration; the
  app calls it when the opt-in is turned off and when the VS Code server restarts.
  A server that merely stops ends nothing: a session runs in the page and keeps
  serving what it activated, and a call that needs the server fails on its own.
- A file root that cannot be read, ports that cannot be minted or a configuration
  that cannot be minted refuses every kind that has extensions; nothing starts.
- A kind that fails to attach is reported in `state.failures` and takes only
  itself down; the other kind starts all the same.
- A session that ends on its own — a bundle that fails, a leg that closes — is
  forgotten through its own `ended` promise, and the rest keeps working.
- `state()` and `subscribe(listener)` are what the settings dialog renders from:
  the scan, its partition, the kinds running right now, why the scan was
  unavailable, which kinds failed and why, and what a pipe announced differently.

## Tests

```
cd packages/vscode && node node_modules/vitest/vitest.mjs run --root browser
```

`tests/scan.test.ts` and `tests/partition.test.ts` cover the scan fetch, the
operator-installed reduction and the partition rule; `tests/session.test.ts`
covers one session's wiring and the pipe cross-check; `tests/bootstrap.test.ts`
covers the lifecycle, the folder authoring, the configuration's minting and
release, and the confinement of the editor port.
