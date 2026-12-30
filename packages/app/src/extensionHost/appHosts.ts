/**
 * The app's extension hosts (change add-app-extension-host, task 4.1): the
 * bootstrap from `@ttyx/vscode/browser` over ttyx's own ports, the server's
 * opt-in and the supervisor's state.
 *
 * Nothing attaches while the opt-in is off — no worker, no socket, no session.
 * A stopped server ends nothing: the worker runs in the page and keeps serving
 * what it activated. A restart or a re-sync (which restarts the server) ends
 * every session, and a running server the hosts have not been bootstrapped
 * against starts them again from a fresh scan.
 */

import {
  type BrowserUriOptions,
  type ConfigurationStore,
  contributedDefaults,
  createExtensionHostWorker,
  resolveHostKind,
  type WorkspaceFolder,
} from "@ttyx/extension-host";
import {
  createExtensionHostBootstrap,
  type ExtensionHostPorts,
  type ExtensionHostState,
  type ExtensionScan,
  type HostApplication,
  type HostTransports,
} from "@ttyx/vscode/browser";
import {
  __resetExtensionColorThemesForTests,
  extensionColorThemeModel,
} from "../models/ExtensionColorThemeModel";
import {
  __resetExtensionIconThemesForTests,
  extensionIconThemeModel,
} from "../models/ExtensionIconThemeModel";
import {
  __resetProductIconThemesForTests,
  productIconThemeModel,
} from "../models/ProductIconThemeModel";
import {
  activeProjectId,
  subscribeActiveProject,
} from "../projects/projectsStore";
import {
  apiUrl,
  getServerEndpoint,
  isServerAvailable,
  wsUrl,
} from "../server/endpoint";
import { fetchVscodeStatus } from "../utils/vscodeApi";
import { createClipboardPort } from "./clipboardPort";
import { createCommandsPort } from "./commandsPort";
import { createExtensionConfiguration } from "./configuration";
import { appEditorDock } from "./editorDock";
import { createEditorPort } from "./editorPort";
import { editorRegistry } from "./editorRegistry";
import { createEditorTabsPort } from "./editorTabsPort";
import { createFileSystemPort } from "./fileSystemPort";
import {
  extensionHostBuiltinRoot,
  extensionHostExtensionsRoot,
  isExtensionHostEnabled,
  loadExtensionHostFlag,
} from "./hostSessions";
import { attachExtensionKeyboard } from "./keyboard";
import {
  createExtensionOutputService,
  type ExtensionOutputService,
} from "./outputService";
import {
  createExtensionStatusBarService,
  type ExtensionStatusBarService,
} from "./statusBarService";
import { createExtensionStoragePort } from "./storagePort";
import {
  createExtensionWindowService,
  type ExtensionWindowService,
} from "./windowService";
import { createWorkspacePort } from "./workspacePort";

/**
 * The runtime version the hosts report, which an extension's `engines.vscode`
 * is checked against. It tracks `packages/vscode/runtime-manifest.json`.
 */
const RUNTIME_VERSION = "1.151.0";

/** How often the supervisor's state is read while the hosts are enabled. */
const POLL_MS = 5000;

const APPLICATION: HostApplication = {
  appName: "ttyx",
  appHost: "web",
  appLanguage: "en",
  appUriScheme: "vscode",
  version: RUNTIME_VERSION,
};

/** A URL a worker or a socket can be opened with, mount path and all. */
const absolute = (path: string): string =>
  new URL(path, window.location.href).href;

/** The running server a bootstrap was attempted against. */
interface ServerIdentity {
  readonly pid: number | null;
  readonly restarts: number;
}

const sameServer = (
  left: ServerIdentity | null,
  right: ServerIdentity,
): boolean =>
  left !== null && left.pid === right.pid && left.restarts === right.restarts;

/**
 * The browser kind's list: the scan's descriptions that ship a `browser` entry
 * point, which is the entry the worker kind's runtime loads.
 */
export const browserExtensions = (scan: ExtensionScan): readonly unknown[] =>
  scan.extensions.filter(
    (description) => resolveHostKind(description, "worker").hosted,
  );

/**
 * The node kind's list: the scan's descriptions that ship a `main` entry point
 * and no `browser` entry point, so an extension the worker cannot run is run
 * where the workspace is a real directory. An extension that ships both entry
 * points is hosted by the worker alone.
 */
export const nodeExtensions = (scan: ExtensionScan): readonly unknown[] =>
  scan.extensions.filter(
    (description) =>
      resolveHostKind(description, "node").hosted &&
      !resolveHostKind(description, "worker").hosted,
  );

export interface AppExtensionHosts {
  /** What the hosts know, as the settings dialog renders it. */
  state(): ExtensionHostState;
  subscribe(listener: (state: ExtensionHostState) => void): () => void;
  /** Ends every session and bootstraps again from a fresh scan. */
  rebootstrap(): Promise<ExtensionHostState>;
  /** Ends every session with the reason given. */
  end(reason: string): void;
  /** Runs a command in the host that declares or registered it. */
  executeCommand(id: string, args?: readonly unknown[]): Promise<unknown>;
  /** The configuration the hosts answer from; null before the first bootstrap. */
  configuration(): ConfigurationStore | null;
  readonly window: ExtensionWindowService;
  readonly statusBar: ExtensionStatusBarService;
  readonly output: ExtensionOutputService;
}

export interface AppExtensionHostDeps {
  /** Mints each kind's transport; ttyx's worker bundle and pipe by default. */
  readonly transports?: HostTransports;
}

/**
 * The `Authorization` value the worker's own requests carry: a browser does
 * not attach the page's session to a worker's requests, so the server's
 * `/token` route hands the page the credential to pass on. No credential
 * configured, or a route that cannot be read, leaves the worker to the
 * browser's own session.
 */
async function workerAuthorization(): Promise<string | undefined> {
  try {
    const response = await fetch(apiUrl("/token"));
    if (!response.ok) return undefined;
    const { token } = (await response.json()) as { token?: string };
    return token ? `Basic ${token}` : undefined;
  } catch {
    return undefined;
  }
}

export function createAppExtensionHosts(
  deps: AppExtensionHostDeps = {},
): AppExtensionHosts {
  const windowService = createExtensionWindowService();
  const statusBarService = createExtensionStatusBarService();
  const outputService = createExtensionOutputService();
  let authorization: string | undefined;
  let configuration: ConfigurationStore | null = null;

  const endpoint = getServerEndpoint();
  const origin =
    endpoint.mode === "remote"
      ? { basePath: "", origin: endpoint.origin }
      : {
          basePath: window.location.pathname.replace(/\/+$/, ""),
          origin: window.location.origin,
        };
  // The roots the server reported: the extensions directory and the runtime
  // package's built-in extensions directory. A getter keeps them current for a
  // host surface created before the status read landed.
  const roots = {
    get extensionsRoot(): string | undefined {
      return extensionHostExtensionsRoot();
    },
    get builtinRoot(): string | undefined {
      return extensionHostBuiltinRoot();
    },
  };
  const browserUri: BrowserUriOptions = {
    ...origin,
    get extensionsRoot() {
      return roots.extensionsRoot;
    },
    get builtinRoot() {
      return roots.builtinRoot;
    },
  };

  const log = (message: string) => console.debug(`[extensionHost] ${message}`);

  const transports: HostTransports = deps.transports ?? {
    worker: () =>
      createExtensionHostWorker({
        workerUrl: absolute(
          apiUrl("/api/vscode/ext-host/extensionHostWorkerMain.js"),
        ),
        nls: {
          messagesUrl: absolute(
            apiUrl("/api/vscode/ext-host/nls.messages.json"),
          ),
          language: "en",
        },
        fileRoot: absolute(apiUrl("/")),
        name: "ttyx extension host",
        authorization,
      }),
    node: () => new WebSocket(wsUrl("/ws/ext-host")),
  };

  const bootstrap = createExtensionHostBootstrap({
    isEnabled: isExtensionHostEnabled,
    scanUrl: apiUrl("/api/vscode/scan-extensions"),
    // The workspace folder is the active project's root, so the root URL
    // is read at every bootstrap rather than captured once: a project
    // switch bootstraps again against the new root.
    fileRootUrl: () =>
      apiUrl(
        `/api/files/root?project=${encodeURIComponent(activeProjectId())}`,
      ),
    transports,
    createPorts: (folders: readonly WorkspaceFolder[]): ExtensionHostPorts => {
      const root = folders[0].uri;
      // The ports address the same project the folder was authored for:
      // the folder is that project's root, and a request against another
      // root would resolve against the wrong tree.
      const project = activeProjectId();
      return {
        editor: createEditorPort({
          registry: editorRegistry,
          root,
          dock: appEditorDock,
        }),
        editorTabs: createEditorTabsPort({ registry: editorRegistry, root }),
        fileSystem: createFileSystemPort(project),
        clipboard: createClipboardPort(),
        storage: createExtensionStoragePort({ root }),
        window: windowService.port,
        statusBar: statusBarService.port,
        output: outputService.port,
        commands: createCommandsPort(),
        workspace: createWorkspacePort(project),
      };
    },
    // ttyx persists the configuration layers per workspace root, so the store
    // is minted once the folder is known and released when the sessions end.
    createConfiguration: ({ folders, scan }) => {
      const minted = createExtensionConfiguration({
        root: folders[0].uri,
        defaults: contributedDefaults(scan.extensions),
      });
      configuration = minted.store;
      return {
        store: minted.store,
        dispose: () => {
          if (configuration === minted.store) configuration = null;
          minted.dispose();
        },
      };
    },
    browserUri,
    // The app hosts both kinds: the worker is initialized with the
    // descriptions that ship a `browser` entry point, and the node session —
    // and the socket it runs over — serves the ones that ship a `main` entry
    // point alone.
    selectHosted: (scan) => ({
      worker: browserExtensions(scan),
      node: nodeExtensions(scan),
    }),
    roots,
    application: APPLICATION,
    log,
  });

  // The app's editors hand the keys the hosted extensions take to the
  // extension host before the editor takes them.
  attachExtensionKeyboard({ keyboard: () => bootstrap.keyboard(), log });

  // A reader by reference (`useSyncExternalStore`) needs the same object until
  // something changes; the bootstrap mints a fresh state on every publish.
  let snapshot = bootstrap.state();
  void extensionIconThemeModel.sync(snapshot.scan, roots);
  void extensionColorThemeModel.sync(snapshot.scan, roots);
  void productIconThemeModel.sync(snapshot.scan, roots);
  bootstrap.subscribe((state) => {
    snapshot = state;
    void extensionIconThemeModel.sync(state.scan, roots);
    void extensionColorThemeModel.sync(state.scan, roots);
    void productIconThemeModel.sync(state.scan, roots);
  });

  const rebootstrap = async (): Promise<ExtensionHostState> => {
    authorization = await workerAuthorization();
    return bootstrap.bootstrap();
  };

  // The hosts' workspace folder is the active project's root, so a project
  // switch ends the running sessions and bootstraps again: the new folder
  // is authored and the old sessions are gone.
  stopProjectWatch = subscribeActiveProject((projectId) => {
    log(`the active project changed to ${projectId}`);
    void rebootstrap();
  });

  return {
    state: () => snapshot,
    subscribe: bootstrap.subscribe,
    rebootstrap,
    end: bootstrap.end,
    executeCommand: (id, args) => {
      const keyboard = bootstrap.keyboard();
      if (!keyboard) {
        return Promise.reject(
          new Error(`no extension host is running to run ${id}`),
        );
      }
      return keyboard.execute(id, args);
    },
    configuration: () => configuration,
    window: windowService,
    statusBar: statusBarService,
    output: outputService,
  };
}

let current: AppExtensionHosts | null = null;

/** Stops the active-project watch of the current hosts, if any. */
let stopProjectWatch: (() => void) | null = null;

/** The app's one extension-host surface, created on first use. */
export function appExtensionHosts(): AppExtensionHosts {
  current ??= createAppExtensionHosts();
  return current;
}

/**
 * Reads the server's opt-in and, while it is on, follows the supervisor: the
 * first running server bootstraps the hosts, a restart ends them and bootstraps
 * again, a stop leaves them running, and a server that answered no scan is
 * asked again on the next poll. Returns the function that stops following.
 */
export async function startAppExtensionHosts(
  options: { pollMs?: number } = {},
): Promise<() => void> {
  await loadExtensionHostFlag();
  if (!isExtensionHostEnabled() || !isServerAvailable()) return () => {};

  const hosts = appExtensionHosts();
  let attached: ServerIdentity | null = null;
  let observing = false;

  const observe = async (): Promise<void> => {
    // A bootstrap can outlast the poll; two of them would race each other.
    if (observing) return;
    observing = true;
    try {
      // A read that failed is not a stopped server: the sessions stay as they are.
      const status = await fetchVscodeStatus().catch(() => null);
      if (status === null) return;
      // A stopped server ends nothing: the worker runs in the page, and a call
      // that needs the server fails on its own.
      if (status.state !== "running") return;
      const identity: ServerIdentity = {
        pid: status.pid,
        restarts: status.restarts,
      };
      if (sameServer(attached, identity)) return;
      if (attached !== null) hosts.end("the VS Code server restarted");
      const state = await hosts.rebootstrap();
      attached = state.scan === null ? null : identity;
    } finally {
      observing = false;
    }
  };

  void observe();
  const timer = window.setInterval(
    () => void observe(),
    options.pollMs ?? POLL_MS,
  );
  return () => window.clearInterval(timer);
}

/** Test seam: forget the singleton so the next use creates a fresh one. */
export function __resetAppExtensionHostsForTests(): void {
  stopProjectWatch?.();
  stopProjectWatch = null;
  current = null;
  __resetExtensionIconThemesForTests();
  __resetExtensionColorThemesForTests();
  __resetProductIconThemesForTests();
}
