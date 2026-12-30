import type { UriComponents } from "../../src/index.js";
import {
  authorInitData,
  authorWorkspaceData,
  createExtensionHostWorker,
  createHostRpc,
  createServiceDispatch,
  createUnsupportedPolicy,
  isMessagePortLike,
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

export interface WorkerBundleResult {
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
    verifyWorkerBundle(): Promise<WorkerBundleResult>;
  }
}

/** How long the host keeps answering once the bundle is initialized. */
const SETTLE_MS = 500;

const remoteUri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
});

/**
 * Attaches the shipped worker bundle to the host core with no extension
 * installed, and reports every frame the bundle wrote to its port.
 */
async function verifyWorkerBundle(): Promise<WorkerBundleResult> {
  const frames: number[][] = [];
  const failures: string[] = [];
  const workerUrl = `${location.origin}/worker.js`;
  const worker = createExtensionHostWorker({
    workerUrl,
    nls: {
      messagesUrl: new URL("nls.messages.json", workerUrl).href,
      language: "en",
    },
    fileRoot: `${location.origin}/`,
  });
  worker.addEventListener("error", (event) =>
    failures.push(`${event.message} (${event.filename}:${event.lineno})`),
  );
  // The recording listens beside the adapter's own channel, so the adapter
  // still drives the port exactly as it does in the app.
  worker.addEventListener("message", (event: MessageEvent) => {
    const port: unknown = event.data;
    if (!isMessagePortLike(port)) return;
    port.addEventListener("message", (message) => {
      if (message.data instanceof ArrayBuffer) {
        frames.push([...new Uint8Array(message.data)]);
      }
    });
    port.start?.();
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
        extensions: [],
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

window.verifyWorkerBundle = verifyWorkerBundle;
