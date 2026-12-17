import type {
  BrowserUriOptions,
  ConfigurationStore,
  HostKind,
  WorkspaceFolder,
} from "@ttyx/extension-host";

import { confineEditorPort } from "./editor-port.js";
import { authorFolders, fetchFileRoot } from "./folders.js";
import {
  type ExtensionHostPartition,
  hostedKinds,
  partitionExtensions,
} from "./partition.js";
import {
  type ExtensionScan,
  fetchExtensionScan,
  operatorInstalled,
} from "./scan.js";
import {
  type ExtensionHostPorts,
  type HostApplication,
  type HostSessionHandle,
  type HostTransports,
  type ScanMismatch,
  startHostSession,
} from "./session.js";

/** Why a kind that has extensions did not start. */
export interface HostFailure {
  readonly kind: HostKind;
  readonly reason: string;
}

/** What the bootstrap knows, as the settings dialog renders it. */
export interface ExtensionHostState {
  /** The scan the hosts were initialized from; null until one is obtained. */
  readonly scan: ExtensionScan | null;
  readonly partition: ExtensionHostPartition | null;
  /** The kinds whose host is attached right now. */
  readonly running: readonly HostKind[];
  /** Why the scan could not be obtained, when it could not. */
  readonly unavailable: string | null;
  readonly failures: readonly HostFailure[];
  /** What a node session's pipe announced differently from the scan. */
  readonly mismatches: readonly ScanMismatch[];
}

/**
 * The configuration both hosts answer from. ttyx persists its layers per
 * workspace root, so the store is minted once the folders are known and
 * released when the sessions end.
 */
export interface HostConfiguration {
  readonly store: ConfigurationStore;
  /** Stops persisting what the hosts write. */
  dispose?(): void;
}

export interface ExtensionHostBootstrapOptions {
  /** The server's opt-in, read at every bootstrap. */
  readonly isEnabled: () => boolean;
  /** Where ttyx serves the runtime's scan (`{base}/api/vscode/scan-extensions`). */
  readonly scanUrl: string;
  /** Where ttyx serves its configured file root (`{base}/api/files/root`). */
  readonly fileRootUrl: string;
  /** Mints each kind's transport; one transport serves one session. */
  readonly transports: HostTransports;
  /** The ports both hosts share, minted for the folders the hosts serve. */
  readonly createPorts: (
    folders: readonly WorkspaceFolder[],
  ) => ExtensionHostPorts | Promise<ExtensionHostPorts>;
  /** The configuration both hosts share, minted for the folders they serve. */
  readonly createConfiguration: (context: {
    readonly folders: readonly WorkspaceFolder[];
    readonly scan: ExtensionScan;
  }) => HostConfiguration | Promise<HostConfiguration>;
  readonly browserUri: BrowserUriOptions;
  readonly application: HostApplication;
  readonly log?: (message: string) => void;
}

export interface ExtensionHostBootstrap {
  /**
   * Ends every running session and bootstraps again: no session survives a
   * bootstrap, and none starts unless the scan succeeds while the opt-in is on.
   */
  bootstrap(): Promise<ExtensionHostState>;
  /** Ends every running session; each takes only itself down. */
  end(reason: string): void;
  state(): ExtensionHostState;
  subscribe(listener: (state: ExtensionHostState) => void): () => void;
}

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/**
 * The app's extension hosts: one scan, split by the kind each extension
 * resolves to, and one session per kind that has extensions. Sessions follow
 * the scan and the server — the app ends them when the opt-in is turned off or
 * the VS Code server stops, and bootstraps again after a re-sync.
 */
export function createExtensionHostBootstrap(
  options: ExtensionHostBootstrapOptions,
): ExtensionHostBootstrap {
  const live = new Map<string, HostSessionHandle>();
  const listeners = new Set<(state: ExtensionHostState) => void>();
  let scan: ExtensionScan | null = null;
  let partition: ExtensionHostPartition | null = null;
  let unavailable: string | null = null;
  let failures: HostFailure[] = [];
  let mismatches: ScanMismatch[] = [];
  let configuration: HostConfiguration | null = null;

  const state = (): ExtensionHostState => ({
    scan,
    partition,
    running: [...live.values()].map((handle) => handle.kind),
    unavailable,
    failures: [...failures],
    mismatches: [...mismatches],
  });

  const publish = (): void => {
    const snapshot = state();
    for (const listener of [...listeners]) listener(snapshot);
  };

  const forget = (handle: HostSessionHandle, reason: string): void => {
    // A session that ends after a same-id replacement took its key must not
    // evict the replacement.
    if (live.get(handle.session.id) !== handle) return;
    live.delete(handle.session.id);
    handle.dispose();
    options.log?.(`${handle.kind} extension host ended: ${reason}`);
    publish();
  };

  const end = (reason: string): void => {
    for (const handle of [...live.values()]) {
      handle.session.end();
      forget(handle, reason);
    }
    configuration?.dispose?.();
    configuration = null;
  };

  const refuse = (
    kinds: readonly HostKind[],
    cause: unknown,
  ): ExtensionHostState => {
    for (const kind of kinds) failures.push({ kind, reason: messageOf(cause) });
    publish();
    return state();
  };

  const run = async (): Promise<ExtensionHostState> => {
    end("the extension host is bootstrapping again");
    failures = [];
    mismatches = [];

    let fetched: ExtensionScan;
    try {
      fetched = operatorInstalled(await fetchExtensionScan(options.scanUrl));
    } catch (error) {
      scan = null;
      partition = null;
      unavailable = messageOf(error);
      publish();
      return state();
    }
    scan = fetched;
    partition = partitionExtensions(fetched);
    unavailable = null;
    publish();

    // The dialog reads the scan whether or not anything is hosted, and a kind
    // with no resolved extension starts nothing — no worker and no socket.
    if (!options.isEnabled()) return state();
    const kinds = hostedKinds(partition);
    if (kinds.length === 0) return state();

    let folders: readonly WorkspaceFolder[];
    try {
      const root = await fetchFileRoot(options.fileRootUrl);
      folders = authorFolders(fetched.authority, [{ path: root }]);
    } catch (error) {
      return refuse(kinds, error);
    }

    let ports: ExtensionHostPorts;
    try {
      const shared = await options.createPorts(folders);
      ports = {
        ...shared,
        editor: confineEditorPort(shared.editor, folders),
      };
    } catch (error) {
      return refuse(kinds, error);
    }

    let minted: HostConfiguration;
    try {
      minted = await options.createConfiguration({ folders, scan: fetched });
    } catch (error) {
      return refuse(kinds, error);
    }
    configuration = minted;

    for (const kind of kinds) {
      try {
        const handle = await startHostSession({
          kind,
          extensions: partition[kind],
          scan: fetched,
          folders,
          ports,
          configuration: minted.store,
          browserUri: options.browserUri,
          application: options.application,
          transports: options.transports,
          log: options.log,
          onMismatch: (mismatch) => {
            mismatches = [...mismatches, mismatch];
            options.log?.(
              `the node session's pipe announced a different ${mismatch.field} than the scan`,
            );
          },
        });
        live.set(handle.session.id, handle);
        void handle.session.ended.then((reason) => forget(handle, reason));
      } catch (error) {
        // A kind that fails to attach takes only itself down; the other kind
        // starts all the same.
        failures.push({ kind, reason: messageOf(error) });
      }
    }
    publish();
    return state();
  };

  let queue: Promise<unknown> = Promise.resolve();

  return {
    bootstrap(): Promise<ExtensionHostState> {
      const next = queue.then(run, run);
      queue = next.then(
        () => undefined,
        () => undefined,
      );
      return next;
    },
    end,
    state,
    subscribe(listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
