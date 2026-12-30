import type { Rpc, RpcDispatch } from "@ttyx/vscode-protocol";
import { asObject } from "@ttyx/vscode-protocol";
import type { CommandsServices, UriComponents } from "../../src/index.js";
import {
  asBrowserUriHandler,
  authorConfigurationInit,
  authorInitData,
  authorWorkspaceData,
  createCommandsServices,
  createEditorServices,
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
import { FakeEditorPort } from "../support/fake-editor-port.js";

export interface WorkspaceEditOptions {
  /** The installed directory of the extension that edits a document. */
  readonly directory: string;
  /** The URI the extension edits, as the host holds it. */
  readonly document: UriComponents;
  /** The server's base path, as the route is mounted. */
  readonly basePath: string;
  /** The page's own session token, which its requests to ttyx carry. */
  readonly token: string;
}

export interface WorkspaceEditResult {
  readonly error: string | null;
  /** What the extension's own `applyEdit` call answered. */
  readonly applied: unknown;
  /** The document's text after the edit. */
  readonly text: string;
  /** Every error the extension host reported. */
  readonly failures: string[];
  /** The marks the extension host reported once it had started up. */
  readonly marks: { readonly name: string; readonly startTime: number }[];
  /** Every call the extension host made to the host, in order. */
  readonly inbound: { readonly nid: number; readonly method: string }[];
  /** Every URI the extension host asked the host to rewrite for the browser. */
  readonly rewrites: { readonly uri: unknown; readonly url: unknown }[];
  /** The arguments of every workspace edit the extension host sent. */
  readonly bulkEdits: unknown[];
  /** The calls the host did not implement. */
  readonly unsupported: { readonly service: string; readonly method: string }[];
  /** The calls the host had never seen. */
  readonly drift: { readonly service: string; readonly method: string }[];
}

declare global {
  interface Window {
    verifyWorkspaceEdit(
      options: WorkspaceEditOptions,
    ): Promise<WorkspaceEditResult>;
  }
}

/** The command the extension answers with what its own edit call returned. */
const RESULT_COMMAND = "ttyx.workspaceEdit.result";

/** How long the extension is given to apply its edit. */
const EDIT_TIMEOUT_MS = 20_000;

const remoteUri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
});

/** A description shaped the way the local runtime's scan emits one. */
const installedExtension = (id: string, directory: string) => ({
  identifier: { value: id, _lower: id.toLowerCase() },
  name: id.slice(id.indexOf(".") + 1),
  publisher: id.slice(0, id.indexOf(".")),
  version: "1.0.0",
  engines: { vscode: "^1.100.0" },
  extensionLocation: remoteUri(`/${directory}`),
  extensionKind: ["ui"],
  browser: "./dist/browser.js",
  activationEvents: ["onStartupFinished"],
  isBuiltin: false,
  capabilities: { untrustedWorkspaces: { supported: true } },
});

/**
 * The `Authorization` header value ttyx's own `/token` route hands the page,
 * which is what the worker kind's requests carry.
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
  const deadline = Date.now() + EDIT_TIMEOUT_MS;
  for (;;) {
    const ids = registeredCommands(commands);
    if (ids.includes(id) || Date.now() > deadline) return ids;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/**
 * Attaches the shipped worker bundle to the host core with one installed
 * extension that edits a document through `vscode.workspace.applyEdit`, and
 * answers what the host did with that edit.
 */
async function verifyWorkspaceEdit(
  options: WorkspaceEditOptions,
): Promise<WorkspaceEditResult> {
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
  const failures: string[] = [];
  const inbound: { nid: number; method: string }[] = [];
  const rewrites: { uri: unknown; url: unknown }[] = [];
  const bulkEdits: unknown[] = [];
  let applied: unknown = null;
  let error: string | null = null;
  const port = new FakeEditorPort();
  port.addDocument({ uri: options.document, text: "one\ntwo", versionId: 1 });
  port.addEditor("editor-1", options.document);
  const workspace = authorWorkspaceData({ id: "verify", name: "verify" });
  let session: Awaited<ReturnType<typeof startWorkerSession>> | null = null;
  try {
    session = await startWorkerSession({
      worker,
      id: "verify",
      initData: authorInitData({
        workspace,
        extensions: [
          installedExtension("ttyx.workspaceEdit", options.directory),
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
    registry.implement("MainThreadExtensionService", {
      $setPerformanceMarks: performanceMarksHandler(marks),
      $asBrowserUri: (method, args, cancellation) => {
        const url = asBrowserUriHandler({
          basePath: options.basePath,
          origin: location.origin,
        })(method, args, cancellation);
        rewrites.push({ uri: Array.isArray(args) ? args[0] : args, url });
        return url;
      },
    });
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );
    const recorded: RpcDispatch = (nid, method, args, cancellation) => {
      inbound.push({ nid, method });
      if (method === "$tryApplyWorkspaceEdit") bulkEdits.push(args);
      if (method === "$onExtensionActivationError") {
        const identifier = asObject(
          Array.isArray(args) ? args[0] : undefined,
        )?.value;
        failures.push(`the extension ${String(identifier)} failed to activate`);
      }
      return dispatch(nid, method, args, cancellation);
    };
    const rpc: Rpc = createHostRpc(session.channel, recorded);
    const commands = createCommandsServices({
      port: { list: () => [], execute: async () => undefined },
      rpc,
    });
    registry.implement("MainThreadCommands", {
      ...commands.handlers.MainThreadCommands,
    });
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
    const editor = createEditorServices({ port, rpc });
    registry.implement("MainThreadDocuments", {
      ...editor.handlers.MainThreadDocuments,
    });
    registry.implement("MainThreadTextEditors", {
      ...editor.handlers.MainThreadTextEditors,
    });
    registry.implement("MainThreadBulkEdits", {
      ...editor.handlers.MainThreadBulkEdits,
    });

    await initializeExtensionHost({
      rpc,
      workspace,
      configuration: authorConfigurationInit(),
    });
    await editor.sync();
    await waitForRegistration(commands, RESULT_COMMAND);
    applied = await commands.execute(RESULT_COMMAND, []);
    session.end();
    await session.ended;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
    session?.end();
  }

  return {
    error,
    applied,
    text: port.textOf(options.document),
    failures,
    marks: marks.list().map((mark) => ({ ...mark })),
    inbound,
    rewrites,
    bulkEdits,
    unsupported: calls.unsupported().map((call) => ({
      service: call.service,
      method: call.method,
    })),
    drift: calls.drift().map((call) => ({
      service: call.service,
      method: call.method,
    })),
  };
}

window.verifyWorkspaceEdit = verifyWorkspaceEdit;
