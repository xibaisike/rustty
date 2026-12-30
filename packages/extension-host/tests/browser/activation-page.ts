import type { Rpc, RpcDispatch } from "@ttyx/vscode-protocol";
import type { CommandsServices, UriComponents } from "../../src/index.js";
import {
  asBrowserUriHandler,
  authorConfigurationInit,
  authorInitData,
  authorWorkspaceData,
  createCommandsServices,
  createExtensionHostWorker,
  createHostRpc,
  createServiceDispatch,
  createStorageServices,
  createUnsupportedPolicy,
  initializeExtensionHost,
  PerformanceMarks,
  performanceMarksHandler,
  ServiceRegistry,
  startWorkerSession,
  UiKind,
  UnimplementedCalls,
} from "../../src/index.js";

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

export interface ActivationOptions {
  /** The installed directory of the extension that declares `onStartupFinished`. */
  readonly startupDirectory: string;
  /** The installed directory of the extension that declares `onCommand`. */
  readonly commandDirectory: string;
  /** The command the startup extension registers while it activates. */
  readonly startupCommand: string;
  /** The command the `onCommand` extension registers while it activates. */
  readonly contributedCommand: string;
  /** The server's base path, as the route is mounted. */
  readonly basePath: string;
  /** The page's own session token, which its requests to ttyx carry. */
  readonly token: string;
}

export interface ActivationResult {
  readonly error: string | null;
  /** Every error event the worker reported, with where it was thrown. */
  readonly failures: string[];
  readonly ended: string | null;
  readonly marks: { name: string; startTime: number }[];
  readonly unsupported: RecordedCall[];
  readonly drift: RecordedCall[];
  /** Every call the host made to the extension host, in order. */
  readonly hostCalls: HostCall[];
  /** Every call the extension host made to the host, in order. */
  readonly inbound: HostCall[];
  /** Every URI the extension host asked the host to rewrite for the browser. */
  readonly rewrites: { readonly uri: unknown; readonly url: unknown }[];
  /** The calls the host had made when the startup extension had registered. */
  readonly callsBeforeExecution: HostCall[];
  /** The commands registered before the host executed anything. */
  readonly registered: readonly string[];
  /** What the host's own execution of the contributed command answered. */
  readonly executed: unknown;
  readonly executionError: string | null;
}

declare global {
  interface Window {
    verifyActivation(options: ActivationOptions): Promise<ActivationResult>;
  }
}

/** How long the startup extension is given to activate on its own. */
const REGISTRATION_TIMEOUT_MS = 20_000;

const remoteUri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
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
  extensionLocation: remoteUri(`/${directory}`),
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
): Promise<readonly string[]> {
  const deadline = Date.now() + REGISTRATION_TIMEOUT_MS;
  for (;;) {
    const ids = registeredCommands(commands);
    if (ids.includes(id) || Date.now() > deadline) return ids;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Attaches the shipped worker bundle to the host core with two installed
 * extensions: one that declares `onStartupFinished`, which the host never asks
 * the extension host to activate, and one that declares `onCommand` for a
 * command, which the host activates before it runs that command.
 */
async function verifyActivation(
  options: ActivationOptions,
): Promise<ActivationResult> {
  const failures: string[] = [];
  const workerUrl = `${location.origin}/api/vscode/ext-host/extensionHostWorkerMain.js`;
  const worker = createExtensionHostWorker({
    workerUrl,
    nls: {
      messagesUrl: new URL("nls.messages.json", workerUrl).href,
      language: "en",
    },
    fileRoot: `${location.origin}/`,
    authorization: await sessionAuthorization(options.basePath, options.token),
  });
  worker.addEventListener("error", (event) =>
    failures.push(`${event.message} (${event.filename}:${event.lineno})`),
  );

  const marks = new PerformanceMarks();
  const calls = new UnimplementedCalls();
  const hostCalls: HostCall[] = [];
  const inbound: HostCall[] = [];
  const rewrites: { uri: unknown; url: unknown }[] = [];
  let callsBeforeExecution: HostCall[] = [];
  let registered: readonly string[] = [];
  let executed: unknown = null;
  let executionError: string | null = null;
  let ended: string | null = null;
  let error: string | null = null;
  try {
    const workspace = authorWorkspaceData({ id: "verify", name: "verify" });
    const session = await startWorkerSession({
      worker,
      id: "verify",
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
        environment: {
          appName: "ttyx",
          appHost: "web",
          appLanguage: "en",
          appUriScheme: "vscode",
          appRoot: remoteUri("/app"),
          globalStorageHome: remoteUri("/global"),
          workspaceStorageHome: remoteUri("/workspace"),
        },
        logsLocation: remoteUri("/logs"),
        nlsBaseUrl: remoteUri("/nls"),
      }),
    });
    const registry = new ServiceRegistry();
    const browserUri = asBrowserUriHandler({
      basePath: options.basePath,
      origin: location.origin,
    });
    registry.implement("MainThreadExtensionService", {
      $setPerformanceMarks: performanceMarksHandler(marks),
      $asBrowserUri: (method, args, cancellation) => {
        const url = browserUri(method, args, cancellation);
        rewrites.push({ uri: Array.isArray(args) ? args[0] : args, url });
        return url;
      },
    });
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );
    const recorded: RpcDispatch = (nid, method, args, cancellation) => {
      inbound.push({ nid, method, args });
      return dispatch(nid, method, args, cancellation);
    };
    const rpc = recordCalls(
      createHostRpc(session.channel, recorded),
      hostCalls,
    );
    const commands = createCommandsServices({
      port: { list: () => [], execute: async () => undefined },
      rpc,
    });
    registry.implement("MainThreadCommands", {
      ...commands.handlers.MainThreadCommands,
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
    registered = await waitForRegistration(commands, options.startupCommand);
    callsBeforeExecution = [...hostCalls];
    try {
      executed = await commands.execute(options.contributedCommand, [
        "from the host",
      ]);
    } catch (cause) {
      executionError = cause instanceof Error ? cause.message : String(cause);
    }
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
    inbound,
    rewrites,
    callsBeforeExecution,
    registered,
    executed,
    executionError,
  };
}

window.verifyActivation = verifyActivation;
