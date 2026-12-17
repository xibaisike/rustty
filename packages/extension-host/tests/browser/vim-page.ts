import { NAME_BY_NID, type Rpc, type RpcDispatch } from "@ttyx/vscode-protocol";
import type {
  CommandsPort,
  CommandsServices,
  EditorApplyEditsOptions,
  EditorEdit,
  EditorRange,
  EditorSelection,
  EditorTabsPort,
  NodeSession,
  OutputChannel,
  OutputPort,
  StatusBarEntry,
  StatusBarPort,
  UriComponents,
  WindowPort,
  WorkerSession,
} from "../../src/index.js";
import {
  asBrowserUriHandler,
  authorConfigurationInit,
  authorInitData,
  authorWorkspaceData,
  ConfigurationStore,
  contributedDefaults,
  createClipboardServices,
  createCommandsServices,
  createConfigurationServices,
  createEditorServices,
  createEditorTabsServices,
  createExtensionHostWorker,
  createFileSystemServices,
  createHostRpc,
  createLoggerServices,
  createOutputServices,
  createServiceDispatch,
  createStatusBarServices,
  createStorageServices,
  createUnsupportedPolicy,
  createWindowServices,
  documentUri,
  initializeExtensionHost,
  PerformanceMarks,
  performanceMarksHandler,
  ServiceRegistry,
  startNodeSession,
  startWorkerSession,
  UiKind,
  UnimplementedCalls,
} from "../../src/index.js";
import { FakeEditorPort } from "../support/fake-editor-port.js";
import { MemoryFileSystem } from "../support/memory-file-system.js";

export interface RecordedCall {
  readonly service: string;
  readonly method: string;
  readonly kind: string | null;
  readonly count: number;
}

export interface HostCall {
  readonly nid: number;
  readonly method: string;
  readonly args: unknown;
}

/** One edit the extension host asked the editor to apply. */
export interface RecordedEdit {
  readonly id: string;
  /** The document version the extension host named. */
  readonly versionId: number;
  /** The version the editor held when the edit arrived. */
  readonly portVersion: number;
  readonly edits: readonly EditorEdit[];
  readonly applied: boolean;
}

/** An editor port that keeps what the extension host asked it to apply. */
class RecordingEditorPort extends FakeEditorPort {
  readonly applied: RecordedEdit[] = [];
  readonly #document: UriComponents;

  constructor(document: UriComponents) {
    super();
    this.#document = document;
  }

  override applyEdits(
    id: string,
    versionId: number,
    edits: readonly EditorEdit[],
    options: EditorApplyEditsOptions,
  ): boolean {
    const portVersion = this.versionOf(this.#document);
    const accepted = super.applyEdits(id, versionId, edits, options);
    this.applied.push({ id, versionId, portVersion, edits, applied: accepted });
    return accepted;
  }
}

/** Where the caret sits once text has been typed over a range. */
function caretAfter(range: EditorRange, text: string): EditorSelection {
  const lines = text.split("\n");
  const line = range.startLineNumber + lines.length - 1;
  const column =
    lines.length === 1
      ? range.startColumn + text.length
      : 1 + lines[lines.length - 1].length;
  return {
    startLineNumber: line,
    startColumn: column,
    endLineNumber: line,
    endColumn: column,
    selectionStartLineNumber: line,
    selectionStartColumn: column,
    positionLineNumber: line,
    positionColumn: column,
  };
}

/**
 * The commands ttyx's own side answers, which is what an extension asks for
 * when it types a character — VS Code's built-in `type`, which the extension
 * host reaches as `default:type` — and when it sets a context key, which an
 * extension awaits while it activates.
 */
function editorCommands(
  editor: RecordingEditorPort,
  typed: { text: string; selections: readonly unknown[] }[],
  settle: () => Promise<void>,
): CommandsPort {
  const context = new Map<string, unknown>();
  return {
    list: () => ["default:type", "_setContext"],
    execute: async (id, args) => {
      if (id === "_setContext") {
        const [key, value] = args;
        if (typeof key !== "string" || key === "") {
          throw new Error("the call names no context key");
        }
        context.set(key, value);
        return undefined;
      }
      if (id !== "default:type") throw new Error(`unexpected command ${id}`);
      const [argument] = args;
      const text = (argument as { text?: unknown } | undefined)?.text;
      if (typeof text !== "string") throw new Error("the call types no text");
      const state = editor.state();
      const view = state.editors.find(
        (entry) => entry.id === state.activeEditorId,
      );
      if (!view) return false;
      typed.push({ text, selections: view.selections });
      const applied = editor.applyEdits(
        view.id,
        editor.versionOf(view.document),
        view.selections.map((selection) => ({
          range: {
            startLineNumber: selection.startLineNumber,
            startColumn: selection.startColumn,
            endLineNumber: selection.endLineNumber,
            endColumn: selection.endColumn,
          },
          text,
        })),
        {},
      );
      if (applied) {
        editor.setSelections(
          view.id,
          view.selections.map((selection) => caretAfter(selection, text)),
        );
      }
      // The editor's own report of the typing has to reach the extension host
      // before the answer, or the extension writes its stale caret back.
      await settle();
      return applied;
    },
  };
}

/** The parts of an installed extension's manifest the host describes it by. */
export interface ExtensionManifest {
  readonly name: string;
  readonly publisher: string;
  readonly version: string;
  readonly engines?: Record<string, string>;
  readonly main?: string;
  readonly browser?: string;
  readonly extensionKind?: readonly string[];
  readonly activationEvents?: readonly string[];
  readonly capabilities?: unknown;
  readonly contributes?: unknown;
}

export interface VimOptions {
  readonly kind: "worker" | "node";
  readonly basePath: string;
  readonly token: string;
  /** The installed directory the worker kind fetches the extension from. */
  readonly extensionDirectory: string;
  /** The extension's own manifest, which the worker kind describes it by. */
  readonly manifest: ExtensionManifest;
  /** The workspace-relative path of the document the extension drives. */
  readonly documentPath: string;
  readonly documentText: string;
  /** One `type` call's text per keystroke, in order. */
  readonly keystrokes: readonly string[];
  /** How long the extension is given to activate on its own. */
  readonly activationTimeoutMs?: number;
}

export interface VimResult {
  readonly error: string | null;
  /** Every error event the worker reported, with where it was thrown. */
  readonly failures: readonly string[];
  readonly ended: string | null;
  readonly marks: { name: string; startTime: number }[];
  readonly unsupported: RecordedCall[];
  readonly drift: RecordedCall[];
  /** Every call the host made to the extension host, in order. */
  readonly hostCalls: HostCall[];
  /** How often the extension host called each `Service.method`, in order. */
  readonly inbound: Record<string, number>;
  /** Every edit the extension host asked the editor to apply, in order. */
  readonly edits: readonly RecordedEdit[];
  /** Every typing the extension asked the editor for, with the selections it typed over. */
  readonly typed: readonly { text: string; selections: readonly unknown[] }[];
  /** The raw arguments of every `$trySetSelections` the extension host sent. */
  readonly selectionCalls: readonly unknown[];
  /** What the extension host reported for every activation that failed. */
  readonly activationErrors: readonly {
    id: string;
    message: string;
  }[];
  /** The distinct unexpected errors the extension host reported. */
  readonly unexpected: readonly string[];
  /** The distinct console messages the extension host forwarded. */
  readonly console: readonly string[];
  readonly registered: readonly string[];
  readonly activated: boolean;
  readonly keystrokeErrors: readonly string[];
  /** The document's text once the keystrokes had been driven. */
  readonly text: string;
  readonly statusBar: readonly string[];
  readonly channels: readonly string[];
}

declare global {
  interface Window {
    verifyVim(options: VimOptions): Promise<VimResult>;
  }
}

const DEFAULT_ACTIVATION_TIMEOUT_MS = 30_000;
const QUIET_MS = 150;
const QUIET_CAP_MS = 5_000;
const DIAGNOSTIC_LIMIT = 20;

const sum = (total: number, count: number): number => total + count;

/** Keeps the distinct messages a run produced, up to a cap. */
function note(messages: string[], message: string): void {
  if (messages.length >= DIAGNOSTIC_LIMIT) return;
  if (!messages.includes(message)) messages.push(message);
}

/** Resolves once nothing has crossed the protocol for a while, or the cap passes. */
async function quiet(activity: () => number): Promise<void> {
  const deadline = Date.now() + QUIET_CAP_MS;
  let seen = activity();
  let still = Date.now();
  while (Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    const now = activity();
    if (now !== seen) {
      seen = now;
      still = Date.now();
      continue;
    }
    if (Date.now() - still >= QUIET_MS) return;
  }
}

const remoteUri = (authority: string, path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority,
  path,
  query: "",
  fragment: "",
});

const environment = (authority: string) => ({
  appName: "ttyx",
  appHost: "web",
  appLanguage: "en",
  appUriScheme: "vscode",
  appRoot: remoteUri(authority, "/app"),
  globalStorageHome: remoteUri(authority, "/global"),
  workspaceStorageHome: remoteUri(authority, "/workspace-storage"),
});

/** The description the local runtime's scan emits for an installed extension. */
const describedExtension = (
  manifest: ExtensionManifest,
  extensionLocation: UriComponents,
) => {
  const id = `${manifest.publisher}.${manifest.name}`;
  return {
    identifier: { value: id, _lower: id.toLowerCase() },
    name: manifest.name,
    publisher: manifest.publisher,
    version: manifest.version,
    engines: manifest.engines ?? { vscode: "^1.90.0" },
    extensionLocation,
    extensionKind: manifest.extensionKind ?? ["ui"],
    main: manifest.main,
    browser: manifest.browser,
    activationEvents: [...(manifest.activationEvents ?? [])],
    contributes: manifest.contributes,
    isBuiltin: false,
    capabilities: manifest.capabilities ?? {
      untrustedWorkspaces: { supported: true },
    },
  };
};

/**
 * The `Authorization` header value ttyx's own `/token` route hands the page,
 * which is what the worker kind's requests carry: a browser does not attach
 * the page's session to a worker's own requests.
 */
async function sessionAuthorization(
  basePath: string,
  token: string,
): Promise<string | undefined> {
  const response = await fetch(`${location.origin}${basePath}/token`, {
    headers: { authorization: `Basic ${token}` },
  });
  const { token: session } = (await response.json()) as { token?: string };
  return session ? `Basic ${session}` : undefined;
}

/** The host side of the protocol, recording every call the host makes. */
function recordCalls(rpc: Rpc, made: HostCall[]): Rpc {
  return new Proxy(rpc, {
    get(target, property, receiver) {
      if (property !== "call") return Reflect.get(target, property, receiver);
      return (nid: number, method: string, args: unknown) => {
        made.push({ nid, method, args });
        return target.call(nid, method, args);
      };
    },
  });
}

const registeredCommands = (commands: CommandsServices): readonly string[] =>
  commands.handlers.MainThreadCommands.$getCommands(
    "$getCommands",
    [],
    undefined,
  ) as readonly string[];

/** The registered commands once the named one is among them, or the wait runs out. */
async function waitForRegistration(
  commands: CommandsServices,
  id: string,
  timeoutMs: number,
): Promise<readonly string[]> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const ids = registeredCommands(commands);
    if (ids.includes(id) || Date.now() > deadline) return ids;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A window that dismisses everything it is shown, as nobody answers. */
function windowPort(): WindowPort {
  return {
    showMessage: async () => undefined,
    showQuickPick: () => ({
      setItems: () => {},
      setError: () => {},
      result: Promise.resolve(undefined),
    }),
    showInput: async () => undefined,
  };
}

function statusBarPort(entries: Map<string, StatusBarEntry>): StatusBarPort {
  return {
    setEntry: (entry) => {
      entries.set(entry.entryId, entry);
    },
    disposeEntry: (entryId) => {
      entries.delete(entryId);
    },
  };
}

function outputPort(channels: Map<string, OutputChannel>): OutputPort {
  return {
    createChannel: (channel) => {
      channels.set(channel.id, channel);
    },
    updateChannel: () => {},
    revealChannel: () => {},
    closeChannel: () => {},
    disposeChannel: (id) => {
      channels.delete(id);
    },
  };
}

function editorTabsPort(document: UriComponents): EditorTabsPort {
  return {
    state: () => [
      {
        id: "group-1",
        isActive: true,
        viewColumn: 0,
        tabs: [
          {
            id: "tab-1",
            label: "notes.txt",
            input: { kind: "document", uri: document },
            isDirty: false,
            isPinned: false,
            isPreview: false,
            isActive: true,
          },
        ],
      },
    ],
    onDidChange: () => () => {},
    closeTabs: () => true,
    closeGroups: () => true,
  };
}

interface AttachedSession {
  readonly session: WorkerSession | NodeSession;
  /** The scanned descriptions the session was initialized with. */
  readonly extensions: readonly unknown[];
}

/**
 * Attaches the kind the run asks for: the worker bundle in a worker the host
 * mints, or the forwarded node leg over ttyx's own route.
 */
async function attach(
  options: VimOptions,
  workspace: ReturnType<typeof authorWorkspaceData>,
  failures: string[],
): Promise<AttachedSession> {
  if (options.kind === "worker") {
    const worker = createExtensionHostWorker({
      workerUrl: `${location.origin}${options.basePath}/api/vscode/ext-host/extensionHostWorkerMain.js`,
      nls: { messages: {}, language: "en" },
      fileRoot: `${location.origin}/`,
      authorization: await sessionAuthorization(
        options.basePath,
        options.token,
      ),
    });
    worker.addEventListener("error", (event) =>
      failures.push(`${event.message} (${event.filename}:${event.lineno})`),
    );
    const extensions = [
      describedExtension(
        options.manifest,
        remoteUri("ttyx", `/${options.extensionDirectory}`),
      ),
    ];
    const session = await startWorkerSession({
      worker,
      id: "vim",
      initData: authorInitData({
        workspace,
        extensions,
        uiKind: UiKind.Web,
        version: "1.151.0",
        remote: { authority: "ttyx" },
        environment: environment("ttyx"),
        logsLocation: remoteUri("ttyx", "/logs"),
        nlsBaseUrl: remoteUri("ttyx", "/nls"),
      }),
    });
    return { session, extensions };
  }

  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${scheme}//${location.host}${options.basePath}/ws/ext-host`,
  );
  let extensions: readonly unknown[] = [];
  const session = await startNodeSession({
    socket,
    authorInitData: (scan) => {
      extensions = scan.extensions;
      return authorInitData({
        workspace,
        extensions: scan.extensions,
        uiKind: UiKind.Web,
        version: "1.151.0",
        remote: { authority: scan.authority },
        environment: environment(scan.authority),
        logsLocation: remoteUri(scan.authority, "/logs"),
        nlsBaseUrl: remoteUri(scan.authority, "/nls"),
      });
    },
  });
  return { session, extensions };
}

/**
 * Runs one installed extension against the host core, in the worker kind or in
 * the node kind, with every service the host implements wired to a port held in
 * memory. It opens one document, waits for the extension to activate on its
 * own, drives the keystrokes it is given through the extension's own `type`
 * command, and reports what the editor holds afterwards.
 */
async function verifyVim(options: VimOptions): Promise<VimResult> {
  const failures: string[] = [];
  const marks = new PerformanceMarks();
  const calls = new UnimplementedCalls();
  const hostCalls: HostCall[] = [];
  const inbound = new Map<string, number>();
  const typed: { text: string; selections: readonly unknown[] }[] = [];
  const selectionCalls: unknown[] = [];
  let edits: readonly RecordedEdit[] = [];
  const activationErrors: { id: string; message: string }[] = [];
  const unexpected: string[] = [];
  const consoleMessages: string[] = [];
  const statusBar = new Map<string, StatusBarEntry>();
  const channels = new Map<string, OutputChannel>();
  const stored = new Map<string, unknown>();
  const clipboard = { text: "" };
  let registered: readonly string[] = [];
  const keystrokeErrors: string[] = [];
  let text = options.documentText;
  let ended: string | null = null;
  let error: string | null = null;
  try {
    const authority = "ttyx";
    const root = remoteUri(authority, "/workspace");
    const document = documentUri(root, options.documentPath);
    const workspace = authorWorkspaceData({
      id: "vim",
      name: "workspace",
      folders: [{ uri: root, name: "workspace", index: 0 }],
    });

    const editor = new RecordingEditorPort(document);
    editor.addDocument({
      uri: document,
      text: options.documentText,
      languageId: "plaintext",
      versionId: 1,
    });
    editor.addEditor("editor-1", document, {
      selections: [
        {
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: 1,
          selectionStartLineNumber: 1,
          selectionStartColumn: 1,
          positionLineNumber: 1,
          positionColumn: 1,
        },
      ],
      visibleRanges: [
        {
          startLineNumber: 1,
          startColumn: 1,
          endLineNumber: 1,
          endColumn: options.documentText.length + 1,
        },
      ],
    });
    editor.activeEditorId = "editor-1";

    const files = new MemoryFileSystem();
    await files.writeFile(
      options.documentPath,
      new TextEncoder().encode(options.documentText),
    );

    const { session, extensions } = await attach(options, workspace, failures);

    const registry = new ServiceRegistry();
    registry.implement("MainThreadExtensionService", {
      $setPerformanceMarks: performanceMarksHandler(marks),
      $asBrowserUri: asBrowserUriHandler({
        basePath: options.basePath,
        origin: location.origin,
      }),
    });
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );
    const recorded: RpcDispatch = (nid, method, args, cancellation) => {
      const label = `${NAME_BY_NID[nid] ?? `nid ${nid}`}.${method}`;
      inbound.set(label, (inbound.get(label) ?? 0) + 1);
      if (method === "$onExtensionActivationError") {
        const [identifier, cause] = Array.isArray(args) ? args : [];
        const id = (identifier as { value?: unknown } | undefined)?.value;
        const message = (cause as { message?: unknown } | undefined)?.message;
        activationErrors.push({
          id: typeof id === "string" ? id : "unknown",
          message: typeof message === "string" ? message : String(cause),
        });
      }
      if (method === "$trySetSelections") selectionCalls.push(args);
      if (method === "$onUnexpectedError") {
        const [cause] = Array.isArray(args) ? args : [];
        const message = (cause as { message?: unknown } | undefined)?.message;
        note(
          unexpected,
          typeof message === "string" ? message : JSON.stringify(cause),
        );
      }
      if (method === "$logExtensionHostMessage") {
        const [entry] = Array.isArray(args) ? args : [];
        const values = (entry as { arguments?: unknown } | undefined)
          ?.arguments;
        note(consoleMessages, JSON.stringify(values ?? entry));
      }
      return dispatch(nid, method, args, cancellation);
    };
    const rpc = recordCalls(
      createHostRpc(session.channel, recorded),
      hostCalls,
    );

    const commands = createCommandsServices({
      port: editorCommands(editor, typed, () => editorServices.sync()),
      rpc,
    });
    const configuration = new ConfigurationStore({
      initial: {
        defaults: contributedDefaults(extensions),
        folders: [{ uri: root }],
      },
      hasWorkspace: true,
    });
    const editorServices = createEditorServices({ port: editor, rpc });
    const windows = createWindowServices({ port: windowPort() });
    registry.implement("MainThreadCommands", {
      ...commands.handlers.MainThreadCommands,
    });
    registry.implement("MainThreadDocuments", {
      ...editorServices.handlers.MainThreadDocuments,
    });
    registry.implement("MainThreadTextEditors", {
      ...editorServices.handlers.MainThreadTextEditors,
    });
    registry.implement("MainThreadConfiguration", {
      ...createConfigurationServices({ store: configuration, rpc }).handlers
        .MainThreadConfiguration,
    });
    registry.implement("MainThreadFileSystem", {
      ...createFileSystemServices({ port: files, root }).handlers
        .MainThreadFileSystem,
    });
    registry.implement("MainThreadClipboard", {
      ...createClipboardServices({
        port: {
          readText: async () => clipboard.text,
          writeText: async (value) => {
            clipboard.text = value;
          },
        },
      }).handlers.MainThreadClipboard,
    });
    registry.implement("MainThreadMessageService", {
      ...windows.handlers.MainThreadMessageService,
    });
    registry.implement("MainThreadQuickOpen", {
      ...windows.handlers.MainThreadQuickOpen,
    });
    registry.implement("MainThreadWindow", {
      ...windows.handlers.MainThreadWindow,
    });
    registry.implement("MainThreadLogger", {
      ...createLoggerServices().handlers.MainThreadLogger,
    });
    registry.implement("MainThreadStatusBar", {
      ...createStatusBarServices({ port: statusBarPort(statusBar) }).handlers
        .MainThreadStatusBar,
    });
    registry.implement("MainThreadOutputService", {
      ...createOutputServices({ port: outputPort(channels) }).handlers
        .MainThreadOutputService,
    });
    registry.implement("MainThreadEditorTabs", {
      ...createEditorTabsServices({ port: editorTabsPort(document), rpc })
        .handlers.MainThreadEditorTabs,
    });
    registry.implement("MainThreadStorage", {
      ...createStorageServices({
        port: {
          get: (shared, key) => stored.get(`${shared}:${key}`),
          set: (shared, key, value) => {
            stored.set(`${shared}:${key}`, value);
          },
        },
      }).handlers.MainThreadStorage,
    });

    await initializeExtensionHost({
      rpc,
      workspace,
      configuration: authorConfigurationInit(configuration.snapshot()),
    });
    await editorServices.sync();

    registered = await waitForRegistration(
      commands,
      "type",
      options.activationTimeoutMs ?? DEFAULT_ACTIVATION_TIMEOUT_MS,
    );
    // The extension answers `type` as soon as it has queued the key, so each
    // keystroke is followed by the protocol falling quiet again.
    const activity = (): number =>
      hostCalls.length + typed.length + [...inbound.values()].reduce(sum, 0);
    for (const keystroke of options.keystrokes) {
      try {
        await commands.execute("type", [{ text: keystroke }]);
      } catch (cause) {
        keystrokeErrors.push(
          cause instanceof Error ? cause.message : String(cause),
        );
      }
      await quiet(activity);
    }
    text = editor.textOf(document);
    edits = editor.applied;

    session.end();
    ended = await session.ended;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }

  return {
    error: error ?? failures[0] ?? null,
    failures,
    ended,
    marks: marks.list().map((mark) => ({ ...mark })),
    unsupported: calls.unsupported().map((call) => ({ ...call })),
    drift: calls.drift().map((call) => ({ ...call })),
    hostCalls,
    inbound: Object.fromEntries(inbound),
    edits,
    typed,
    selectionCalls,
    activationErrors,
    unexpected,
    console: consoleMessages,
    registered,
    activated: registered.includes("type"),
    keystrokeErrors,
    text,
    statusBar: [...statusBar.values()].map((entry) => entry.text),
    channels: [...channels.values()].map((channel) => channel.name),
  };
}

window.verifyVim = verifyVim;
