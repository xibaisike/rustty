import {
  absoluteRootedPath,
  asBrowserUriHandler,
  authorConfigurationInit,
  authorInitData,
  authorWorkspaceData,
  type BrowserUriOptions,
  type ClipboardPort,
  type CommandsPort,
  type ConfigurationStore,
  createClipboardServices,
  createCommandsServices,
  createConfigurationServices,
  createEditorServices,
  createEditorTabsServices,
  createFileSystemServices,
  createHostRpc,
  createKeyboard,
  createLoggerServices,
  createOutputServices,
  createServiceDispatch,
  createStatusBarServices,
  createStorageServices,
  createUnsupportedPolicy,
  createWindowServices,
  createWorkspaceServices,
  documentUri,
  type EditorPort,
  type EditorTabsPort,
  type ExtensionRoots,
  FileSystemError,
  type FileSystemPort,
  type HostKeyboard,
  type HostKind,
  type HostSession,
  initializeExtensionHost,
  type NodeSession,
  type NodeSocketLike,
  type OutputPort,
  PerformanceMarks,
  type PipeScan,
  performanceMarksHandler,
  ServiceRegistry,
  type StatusBarPort,
  type StoragePort,
  startNodeSession,
  startWorkerSession,
  UiKind,
  UnimplementedCalls,
  type WindowPort,
  type WorkerLike,
  type WorkerSession,
  type WorkspaceFolder,
  type WorkspacePort,
} from "@ttyx/extension-host";
import { asObject, NAME_BY_NID, type RpcDispatch } from "@ttyx/vscode-protocol";

import type { ExtensionScan } from "./scan.js";

/** The workspace every host is initialized with. */
const WORKSPACE_ID = "ttyx";
const WORKSPACE_NAME = "ttyx";

/**
 * Where the extension host writes its own logs, output channels and storage,
 * inside the folder the host was initialized with: the host's file access
 * serves that folder and nothing else.
 */
const LOGS_DIRECTORY = ".ttyx/extension-host";
const WORKSPACE_STORAGE_DIRECTORY = `${LOGS_DIRECTORY}/workspace-storage`;
const GLOBAL_STORAGE_DIRECTORY = `${LOGS_DIRECTORY}/global-storage`;

/** The ports every host shares; none of them holds extension-host state. */
export interface ExtensionHostPorts {
  readonly editor: EditorPort;
  readonly editorTabs: EditorTabsPort;
  readonly fileSystem: FileSystemPort;
  readonly clipboard: ClipboardPort;
  readonly storage: StoragePort;
  readonly window: WindowPort;
  readonly statusBar: StatusBarPort;
  readonly output: OutputPort;
  readonly commands: CommandsPort;
  readonly workspace: WorkspacePort;
}

/** How each kind's transport is minted; one transport serves one session. */
export interface HostTransports {
  readonly worker: () => WorkerLike;
  readonly node: () => NodeSocketLike | Promise<NodeSocketLike>;
}

/** What ttyx answers an extension host about itself. */
export interface HostApplication {
  readonly appName: string;
  readonly appHost: string;
  readonly appLanguage: string;
  readonly appUriScheme: string;
  /** The runtime version the extension host reports. */
  readonly version: string;
}

/** A field a node session's pipe announced differently from the scan. */
export interface ScanMismatch {
  readonly field: "authority";
  readonly fetched: unknown;
  readonly announced: unknown;
}

export interface HostSessionOptions {
  readonly kind: HostKind;
  /** The scan's descriptions resolved to this kind, and nothing else. */
  readonly extensions: readonly unknown[];
  readonly scan: ExtensionScan;
  /** The roots the scan addresses its extensions under. */
  readonly roots: ExtensionRoots;
  readonly folders: readonly WorkspaceFolder[];
  readonly ports: ExtensionHostPorts;
  readonly configuration: ConfigurationStore;
  readonly browserUri: BrowserUriOptions;
  readonly application: HostApplication;
  readonly transports: HostTransports;
  readonly log?: (message: string) => void;
  readonly onMismatch?: (mismatch: ScanMismatch) => void;
}

export interface HostSessionHandle {
  readonly kind: HostKind;
  readonly session: HostSession;
  /** The keys the extensions this host serves take. */
  readonly keyboard: HostKeyboard;
  /** Stops following the shared ports; the session may already have ended. */
  dispose(): void;
}

/**
 * What a node session's pipe announced differently from the fetched scan. The
 * fetched scan stays the source of truth; a mismatch is recorded, never adopted.
 */
export function compareScans(
  fetched: ExtensionScan,
  announced: PipeScan,
): readonly ScanMismatch[] {
  const mismatches: ScanMismatch[] = [];
  if (fetched.authority !== announced.authority) {
    mismatches.push({
      field: "authority",
      fetched: fetched.authority,
      announced: announced.authority,
    });
  }
  return mismatches;
}

/**
 * The description with its location resolved to the path the disk holds. A
 * scan addresses an extension under the root it lives in, and a host that
 * loads an extension's code from the disk needs the path itself.
 */
function absoluteLocation(
  description: unknown,
  roots: ExtensionRoots,
): unknown {
  const record = asObject(description);
  const location = record ? asObject(record.extensionLocation) : undefined;
  const path = location?.path;
  if (typeof path !== "string") return description;
  const absolute = absoluteRootedPath(path, roots);
  if (absolute === null) return description;
  return { ...record, extensionLocation: { ...location, path: absolute } };
}

/**
 * The description with a location the runtime can join a path onto: a URI that
 * carries an authority must have a path that begins with a slash, and the
 * runtime joins the entry point onto the location as it activates an extension.
 */
function joinableLocation(description: unknown): unknown {
  const record = asObject(description);
  const location = record ? asObject(record.extensionLocation) : undefined;
  const path = location?.path;
  if (typeof path !== "string" || path.startsWith("/")) return description;
  return { ...record, extensionLocation: { ...location, path: `/${path}` } };
}

const causeMessage = (cause: unknown): string => {
  if (cause instanceof Error) return cause.message;
  const record = asObject(cause);
  if (typeof record?.message === "string" && record.message)
    return record.message;
  if (typeof cause === "string") return cause;
  try {
    return JSON.stringify(cause) ?? String(cause);
  } catch {
    return String(cause);
  }
};

/** The dispatch every call reaches, with what the extension host reported. */
function reporting(
  dispatch: RpcDispatch,
  log: (message: string) => void,
): RpcDispatch {
  return (nid, method, args, cancellation) => {
    const label = `${NAME_BY_NID[nid] ?? `nid ${nid}`}.${method}`;
    const list = Array.isArray(args) ? (args as readonly unknown[]) : [];
    if (method === "$onExtensionActivationError") {
      const identifier = asObject(list[0])?.value;
      log(
        `extension ${String(identifier)} failed to activate: ${causeMessage(list[1])}`,
      );
    } else if (method === "$onUnexpectedError") {
      log(`unexpected error in ${label}: ${causeMessage(list[0])}`);
    } else if (method === "$logExtensionHostMessage") {
      log(`extension host: ${JSON.stringify(list[0] ?? null)}`);
    }
    return dispatch(nid, method, args, cancellation);
  };
}

/**
 * Starts one kind's host and answers its calls. Everything that holds
 * extension-host state — the registry, the editor mirror, the command
 * registry and every service that pushes over this session's own call
 * protocol — is built here, over the ports both hosts share.
 */
export async function startHostSession({
  kind,
  extensions,
  scan,
  roots,
  folders,
  ports,
  configuration,
  browserUri,
  application,
  transports,
  log = () => {},
  onMismatch,
}: HostSessionOptions): Promise<HostSessionHandle> {
  const label = `ttyx ${kind} extension host`;
  const root = folders[0].uri;
  const workspace = authorWorkspaceData({
    id: WORKSPACE_ID,
    name: WORKSPACE_NAME,
    folders,
  });
  // One scan initializes every host, so the initialization data is authored
  // from the fetched authority and this kind's partition only. The node kind's
  // host loads an extension's code from the disk, so its locations are the
  // absolute paths the scan's roots name; the worker kind fetches its code
  // through the resource route, which addresses it by the root itself.
  const initData = authorInitData({
    workspace,
    extensions: extensions.map((description) =>
      joinableLocation(
        kind === "node" ? absoluteLocation(description, roots) : description,
      ),
    ),
    uiKind: UiKind.Web,
    version: application.version,
    remote: { authority: scan.authority },
    environment: {
      appName: application.appName,
      appHost: application.appHost,
      appLanguage: application.appLanguage,
      appUriScheme: application.appUriScheme,
      // The runtime resolves its storage paths from these while it starts, and
      // a host that leaves them out fails every extension's activation.
      workspaceStorageHome: documentUri(root, WORKSPACE_STORAGE_DIRECTORY),
      globalStorageHome: documentUri(root, GLOBAL_STORAGE_DIRECTORY),
    },
    logsLocation: documentUri(root, LOGS_DIRECTORY),
  });

  const session: WorkerSession | NodeSession =
    kind === "worker"
      ? await startWorkerSession({
          worker: transports.worker(),
          label,
          initData,
        })
      : await startNodeSession({
          socket: await transports.node(),
          label,
          authorInitData: (announced) => {
            for (const mismatch of compareScans(scan, announced))
              onMismatch?.(mismatch);
            return initData;
          },
        });

  const registry = new ServiceRegistry();
  const calls = new UnimplementedCalls();
  const marks = new PerformanceMarks();
  registry.implement("MainThreadExtensionService", {
    $setPerformanceMarks: performanceMarksHandler(marks),
    $asBrowserUri: asBrowserUriHandler(browserUri),
  });
  const rpc = createHostRpc(
    session.channel,
    reporting(
      createServiceDispatch(registry, createUnsupportedPolicy(calls)),
      log,
    ),
  );

  const editor = createEditorServices({ port: ports.editor, rpc });
  const commands = createCommandsServices({ port: ports.commands, rpc });
  const keyboard = createKeyboard({ extensions, commands });
  const settings = createConfigurationServices({
    store: configuration,
    rpc,
  });
  const tabs = createEditorTabsServices({ port: ports.editorTabs, rpc });
  const windows = createWindowServices({ port: ports.window });

  registry.implement(
    "MainThreadCommands",
    commands.handlers.MainThreadCommands,
  );
  registry.implement(
    "MainThreadDocuments",
    editor.handlers.MainThreadDocuments,
  );
  registry.implement(
    "MainThreadBulkEdits",
    editor.handlers.MainThreadBulkEdits,
  );
  registry.implement(
    "MainThreadTextEditors",
    editor.handlers.MainThreadTextEditors,
  );
  registry.implement(
    "MainThreadConfiguration",
    settings.handlers.MainThreadConfiguration,
  );
  registry.implement(
    "MainThreadFileSystem",
    createFileSystemServices({ port: ports.fileSystem, root }).handlers
      .MainThreadFileSystem,
  );
  registry.implement(
    "MainThreadClipboard",
    createClipboardServices({ port: ports.clipboard }).handlers
      .MainThreadClipboard,
  );
  registry.implement(
    "MainThreadMessageService",
    windows.handlers.MainThreadMessageService,
  );
  registry.implement(
    "MainThreadQuickOpen",
    windows.handlers.MainThreadQuickOpen,
  );
  registry.implement("MainThreadWindow", windows.handlers.MainThreadWindow);
  registry.implement(
    "MainThreadLogger",
    createLoggerServices().handlers.MainThreadLogger,
  );
  registry.implement(
    "MainThreadStatusBar",
    createStatusBarServices({ port: ports.statusBar }).handlers
      .MainThreadStatusBar,
  );
  registry.implement(
    "MainThreadOutputService",
    createOutputServices({ port: ports.output }).handlers
      .MainThreadOutputService,
  );
  registry.implement(
    "MainThreadEditorTabs",
    tabs.handlers.MainThreadEditorTabs,
  );
  registry.implement(
    "MainThreadStorage",
    createStorageServices({ port: ports.storage }).handlers.MainThreadStorage,
  );
  registry.implement(
    "MainThreadWorkspace",
    createWorkspaceServices({ port: ports.workspace, root }).handlers
      .MainThreadWorkspace,
  );

  const dispose = (): void => {
    editor.dispose();
    settings.dispose();
    tabs.dispose();
  };

  try {
    // The extension host writes its logs and output channels through the
    // host's own file access, which serves the folder it was initialized with.
    await ensureLogsDirectory(ports.fileSystem);
    await initializeExtensionHost({
      rpc,
      workspace,
      configuration: authorConfigurationInit(configuration.snapshot()),
    });
    await editor.sync();
  } catch (error) {
    session.end();
    dispose();
    throw error;
  }

  return { kind, session, keyboard, dispose };
}

/** The logs directory, which an earlier bootstrap may already have made. */
async function ensureLogsDirectory(port: FileSystemPort): Promise<void> {
  try {
    await port.createDirectory(LOGS_DIRECTORY);
  } catch (error) {
    if (!(error instanceof FileSystemError && error.code === "EntryExists"))
      throw error;
  }
}
