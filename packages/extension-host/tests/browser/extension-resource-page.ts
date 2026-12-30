import type { UriComponents } from "../../src/index.js";
import {
  asBrowserUriHandler,
  authorInitData,
  authorWorkspaceData,
  createExtensionHostWorker,
  createHostRpc,
  createServiceDispatch,
  createUnsupportedPolicy,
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

export interface ExtensionResourceOptions {
  /** The installed extension's directory, under the server's extensions dir. */
  readonly extensionDirectory: string;
  /** The server's base path, as the route is mounted. */
  readonly basePath: string;
  /** The page's own session token, which its requests to ttyx carry. */
  readonly token: string;
}

export interface ExtensionResourceResult {
  /** Every frame the bundle wrote to the port it handed back, in order. */
  readonly frames: number[][];
  readonly ended: string | null;
  readonly error: string | null;
  /** Every error event the worker reported, with where it was thrown. */
  readonly failures: string[];
  readonly marks: { name: string; startTime: number }[];
  readonly unsupported: RecordedCall[];
  readonly drift: RecordedCall[];
}

declare global {
  interface Window {
    verifyExtensionResource(
      options: ExtensionResourceOptions,
    ): Promise<ExtensionResourceResult>;
  }
}

/** How long the host keeps answering while the extension host starts up. */
const SETTLE_MS = 5000;

const remoteUri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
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

/**
 * Attaches the shipped worker bundle to the host core with one installed
 * extension, which the worker kind has to fetch through the resource route
 * before it can run the extension's code.
 */
async function verifyExtensionResource(
  options: ExtensionResourceOptions,
): Promise<ExtensionResourceResult> {
  const frames: number[][] = [];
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
  worker.addEventListener("message", (event: MessageEvent) => {
    const port: unknown = event.data;
    if (typeof port !== "object" || port === null || !("postMessage" in port))
      return;
    (port as MessagePort).addEventListener("message", (message) => {
      if (message.data instanceof ArrayBuffer) {
        frames.push([...new Uint8Array(message.data)]);
      }
    });
    (port as MessagePort).start();
  });

  const marks = new PerformanceMarks();
  const calls = new UnimplementedCalls();
  let ended: string | null = null;
  let error: string | null = null;
  try {
    const session = await startWorkerSession({
      worker,
      id: "verify",
      initData: authorInitData({
        workspace: authorWorkspaceData({ id: "verify", name: "verify" }),
        extensions: [
          {
            identifier: { value: "ttyx.probe", _lower: "ttyx.probe" },
            name: "probe",
            publisher: "ttyx",
            version: "1.0.0",
            engines: { vscode: "^1.100.0" },
            extensionLocation: remoteUri(`/${options.extensionDirectory}`),
            extensionKind: ["ui"],
            browser: "./dist/browser.js",
            activationEvents: ["onStartupFinished"],
            isBuiltin: false,
            capabilities: { untrustedWorkspaces: { supported: true } },
          },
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
      $asBrowserUri: asBrowserUriHandler({
        basePath: options.basePath,
        origin: location.origin,
      }),
    });
    createHostRpc(
      session.channel,
      createServiceDispatch(registry, createUnsupportedPolicy(calls)),
    );
    await new Promise((resolve) => setTimeout(resolve, SETTLE_MS));
    session.end();
    ended = await session.ended;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  }

  return {
    frames,
    ended,
    error: error ?? failures[0] ?? null,
    failures,
    marks: marks.list().map((mark) => ({ ...mark })),
    unsupported: calls.unsupported().map((call) => ({ ...call })),
    drift: calls.drift().map((call) => ({ ...call })),
  };
}

window.verifyExtensionResource = verifyExtensionResource;
