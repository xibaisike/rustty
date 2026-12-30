import type { RpcChannel, RpcDispatch } from "@ttyx/vscode-protocol";
import type { CommandsServices, UriComponents } from "../../src/index.js";
import {
  asBrowserUriHandler,
  authorConfigurationInit,
  authorInitData,
  authorWorkspaceData,
  createCommandsServices,
  createExtensionHostWorker,
  createHostRpc,
  createLoggerServices,
  createServiceDispatch,
  createStorageServices,
  createUnsupportedPolicy,
  createWindowServices,
  initializeExtensionHost,
  PerformanceMarks,
  performanceMarksHandler,
  ServiceRegistry,
  startNodeSession,
  startWorkerSession,
  UiKind,
  UnimplementedCalls,
} from "../../src/index.js";

/** The kind whose session is ended mid-run. */
export type FailureKind = "worker" | "node";

/** A command the terminal runs, and what only its output can show. */
export interface TerminalProbe {
  readonly command: string;
  readonly expect: string;
}

export interface FailureOptions {
  /** The server's base path, as the routes are mounted. */
  readonly basePath: string;
  /** The page's own session token, which its requests to ttyx carry. */
  readonly token: string;
  /** The installed directory of the extension that declares `onStartupFinished`. */
  readonly startupDirectory: string;
  /** The installed directory of the extension that declares `onCommand`. */
  readonly commandDirectory: string;
  /** The command the host runs in the extension host. */
  readonly contributedCommand: string;
  readonly argument: string;
  /** The file the run reads through ttyx's own file access. */
  readonly filePath: string;
  /** The terminal session the run attaches to. */
  readonly sessionName: string;
  /** The first probe runs before a session is ended, the second after. */
  readonly probes: readonly [TerminalProbe, TerminalProbe];
  readonly fail: FailureKind;
}

export interface FailureResult {
  readonly error: string | null;
  /** Why the ended session reported that it ended. */
  readonly ended: string | null;
  readonly terminalBefore: boolean;
  readonly terminalAfter: boolean;
  readonly fileBefore: string;
  readonly fileAfter: string;
  /** What each kind's extension host answered before anything ended. */
  readonly executedBefore: { readonly worker: unknown; readonly node: unknown };
  /** What the surviving kind's extension host answered afterwards. */
  readonly executedAfter: unknown;
  readonly survivorError: string | null;
  /** What the extension hosts reported about themselves during the run. */
  readonly reports: readonly string[];
}

declare global {
  interface Window {
    verifyFailure(options: FailureOptions): Promise<FailureResult>;
  }
}

const SETTLE_TIMEOUT_MS = 20_000;

/** The client and server opcodes the terminal protocol carries output under. */
const OUTPUT = "0";
const INPUT = "0";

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

/** A description shaped the way the local runtime's scan emits one. */
const installedExtension = (
  id: string,
  directory: string,
  activationEvents: readonly string[],
) => ({
  identifier: { value: id, _lower: id },
  name: id.slice(id.indexOf(".") + 1),
  publisher: id.slice(0, id.indexOf(".")),
  version: "1.0.0",
  engines: { vscode: "^1.100.0" },
  extensionLocation: remoteUri("ttyx", `/${directory}`),
  extensionKind: ["ui"],
  browser: "./dist/browser.js",
  activationEvents: [...activationEvents],
  isBuiltin: false,
  capabilities: { untrustedWorkspaces: { supported: true } },
});

/**
 * The `Authorization` header value ttyx's own `/token` route hands the page,
 * which is what the worker kind's requests carry: a browser does not attach
 * the page's session to a worker's own requests.
 */
async function sessionAuthorization(
  basePath: string,
  token: string,
): Promise<string | undefined> {
  const response = await fetch(`${basePath}/token`, {
    headers: { authorization: `Basic ${token}` },
  });
  const { token: session } = (await response.json()) as { token?: string };
  return session ? `Basic ${session}` : undefined;
}

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

function withTimeout<T>(
  promise: Promise<T>,
  message: string,
  timeoutMs = SETTLE_TIMEOUT_MS,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

interface Terminal {
  /** Runs a command and reports whether its output showed what it prints. */
  probe(probe: TerminalProbe): Promise<boolean>;
  close(): void;
}

/** Attaches to a terminal session the way ttyx's own client does. */
async function openTerminal(options: FailureOptions): Promise<Terminal> {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${scheme}//${location.host}${options.basePath}/ws`,
    "tty",
  );
  socket.binaryType = "arraybuffer";
  const output: string[] = [];
  socket.addEventListener("message", (event) => {
    const frame = new Uint8Array(event.data as ArrayBuffer);
    if (frame.length === 0) return;
    if (String.fromCharCode(frame[0]) !== OUTPUT) return;
    output.push(new TextDecoder().decode(frame.subarray(1)));
  });
  await withTimeout(
    new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener(
        "error",
        () => reject(new Error("the terminal socket failed")),
        { once: true },
      );
    }),
    "the terminal socket never opened",
  );
  socket.send(
    JSON.stringify({
      columns: 80,
      rows: 24,
      // The protocol names the handshake's credential `AuthToken`.
      AuthToken: options.token,
      pid: options.sessionName,
    }),
  );
  const write = (text: string) => {
    const body = new TextEncoder().encode(text);
    const frame = new Uint8Array(body.length + 1);
    frame[0] = INPUT.charCodeAt(0);
    frame.set(body, 1);
    socket.send(frame);
  };
  return {
    async probe(probe) {
      write(`${probe.command}\n`);
      const deadline = Date.now() + SETTLE_TIMEOUT_MS;
      while (Date.now() < deadline) {
        if (output.join("").includes(probe.expect)) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return false;
    },
    close: () => socket.close(),
  };
}

/** Reads a file through ttyx's own file access. */
async function readFile(options: FailureOptions): Promise<string> {
  const response = await fetch(
    `${options.basePath}/api/files/text?path=${encodeURIComponent(options.filePath)}`,
    { headers: { authorization: `Basic ${options.token}` } },
  );
  if (!response.ok) {
    throw new Error(`the file read answered ${response.status}`);
  }
  const file = (await response.json()) as { content?: string };
  return file.content ?? "";
}

interface Hosted {
  readonly id: FailureKind;
  readonly ended: Promise<string>;
  /** Runs the contributed command in this kind's extension host. */
  execute(): Promise<unknown>;
  /** Ends the session the way a failing extension host does. */
  fail(): void;
  end(): void;
}

/** Wires the host core to a session and initializes its extension host. */
async function serve(
  channel: RpcChannel,
  options: FailureOptions,
  workspace: ReturnType<typeof authorWorkspaceData>,
  problems: string[],
): Promise<CommandsServices> {
  const registry = new ServiceRegistry();
  registry.implement("MainThreadExtensionService", {
    $asBrowserUri: asBrowserUriHandler({
      basePath: options.basePath,
      origin: location.origin,
    }),
    $setPerformanceMarks: performanceMarksHandler(new PerformanceMarks()),
  });
  const dispatch = createServiceDispatch(
    registry,
    createUnsupportedPolicy(new UnimplementedCalls()),
  );
  // What the extension host reports about itself is the only account of why an
  // extension did not activate, and the session ending drops it otherwise.
  const reported: RpcDispatch = (nid, method, args, cancellation) => {
    if (
      method === "$onExtensionActivationError" ||
      method === "$onUnexpectedError" ||
      method === "$logExtensionHostMessage"
    ) {
      problems.push(`${method}: ${JSON.stringify(args)}`);
    }
    return dispatch(nid, method, args, cancellation);
  };
  const rpc = createHostRpc(channel, reported);
  const commands = createCommandsServices({
    port: { list: () => [], execute: async () => undefined },
    rpc,
  });
  registry.implement("MainThreadCommands", {
    ...commands.handlers.MainThreadCommands,
  });
  // The extension host awaits the window's initial state and its own logger
  // without a catch, so a session that leaves either unimplemented ends with
  // unhandled rejections instead of an activated extension.
  const windows = createWindowServices({
    port: {
      showMessage: async () => undefined,
      showQuickPick: () => ({
        setItems: () => {},
        setError: () => {},
        result: Promise.resolve(undefined),
      }),
      showInput: async () => undefined,
    },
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
  // The extension host asks for an extension's storage while it activates,
  // and an extension whose storage call is rejected fails to activate.
  const stored = new Map<string, unknown>();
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
    configuration: authorConfigurationInit(),
  });
  return commands;
}

async function hostWorker(
  options: FailureOptions,
  workspace: ReturnType<typeof authorWorkspaceData>,
  problems: string[],
): Promise<Hosted> {
  const workerUrl = `${location.origin}${options.basePath}/api/vscode/ext-host/extensionHostWorkerMain.js`;
  const worker = createExtensionHostWorker({
    workerUrl,
    nls: {
      messagesUrl: new URL("nls.messages.json", workerUrl).href,
      language: "en",
    },
    fileRoot: `${location.origin}/`,
    authorization: await sessionAuthorization(options.basePath, options.token),
  });
  const session = await startWorkerSession({
    worker,
    id: "worker",
    initData: authorInitData({
      workspace,
      extensions: [
        installedExtension("ttyx.startup", options.startupDirectory, [
          "onStartupFinished",
        ]),
        installedExtension("ttyx.command", options.commandDirectory, [
          `onCommand:${options.contributedCommand}`,
        ]),
      ],
      uiKind: UiKind.Web,
      version: "1.151.0",
      remote: { authority: "ttyx" },
      environment: environment("ttyx"),
      logsLocation: remoteUri("ttyx", "/logs"),
      nlsBaseUrl: remoteUri("ttyx", "/nls"),
    }),
  });
  const commands = await serve(session.channel, options, workspace, problems);
  return {
    id: "worker",
    ended: session.ended,
    execute: () =>
      commands.execute(options.contributedCommand, [options.argument]),
    // A worker that fails reports an error event, which is what the session
    // ends on; terminating it from here would end nothing the host can see.
    fail: () =>
      worker.dispatchEvent(
        new ErrorEvent("error", {
          message: "the extension host worker failed",
        }),
      ),
    end: () => session.end(),
  };
}

async function hostNode(
  options: FailureOptions,
  workspace: ReturnType<typeof authorWorkspaceData>,
  problems: string[],
): Promise<Hosted> {
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  const socket = new WebSocket(
    `${scheme}//${location.host}${options.basePath}/ws/ext-host`,
  );
  const session = await startNodeSession({
    socket,
    authorInitData: (scan) =>
      authorInitData({
        workspace,
        extensions: scan.extensions,
        uiKind: UiKind.Web,
        version: "1.151.0",
        remote: { authority: scan.authority },
        environment: environment(scan.authority),
        // The server-side extension host creates this directory itself, so it
        // has to be the location the runtime reported, not one of this page's.
        logsLocation: scan.environment.logsPath as UriComponents,
        nlsBaseUrl: remoteUri(scan.authority, "/nls"),
      }),
  });
  const commands = await serve(session.channel, options, workspace, problems);
  return {
    id: "node",
    ended: session.ended,
    execute: () =>
      commands.execute(options.contributedCommand, [options.argument]),
    // The forwarded leg going away is the node kind's failure.
    fail: () => socket.close(),
    end: () => session.end(),
  };
}

/**
 * Runs both kinds side by side against a ttyx server, ends one of them the way
 * a failing extension host ends, and reports what the terminal, the file
 * access and the surviving session answered before and after.
 */
async function verifyFailure(options: FailureOptions): Promise<FailureResult> {
  let error: string | null = null;
  let ended: string | null = null;
  let terminalBefore = false;
  let terminalAfter = false;
  let fileBefore = "";
  let fileAfter = "";
  let executedBefore: { worker: unknown; node: unknown } = {
    worker: null,
    node: null,
  };
  let executedAfter: unknown = null;
  let survivorError: string | null = null;
  let terminal: Terminal | undefined;
  let survivor: Hosted | undefined;
  const reports: string[] = [];

  try {
    const workspace = authorWorkspaceData({ id: "verify", name: "verify" });
    terminal = await openTerminal(options);
    terminalBefore = await terminal.probe(options.probes[0]);
    fileBefore = await readFile(options);

    const worker = await hostWorker(options, workspace, reports);
    const node = await hostNode(options, workspace, reports);
    executedBefore = {
      worker: await worker.execute(),
      node: await node.execute(),
    };

    const failed = options.fail === "worker" ? worker : node;
    survivor = options.fail === "worker" ? node : worker;
    failed.fail();
    ended = await withTimeout(
      failed.ended,
      `the ${failed.id} session never reported that it ended`,
    );

    try {
      executedAfter = await survivor.execute();
    } catch (cause) {
      survivorError = messageOf(cause);
    }
    terminalAfter = await terminal.probe(options.probes[1]);
    fileAfter = await readFile(options);
  } catch (cause) {
    error = messageOf(cause);
  } finally {
    terminal?.close();
    survivor?.end();
  }

  return {
    error,
    ended,
    terminalBefore,
    terminalAfter,
    fileBefore,
    fileAfter,
    executedBefore,
    executedAfter,
    survivorError,
    reports,
  };
}

window.verifyFailure = verifyFailure;
