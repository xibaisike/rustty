import { asObject, encodeUtf8 } from "@ttyx/vscode-protocol";
import type { HostSession } from "./lifecycle.js";
import {
  isMessagePortLike,
  type MessagePortLike,
  PortChannel,
} from "./port-channel.js";

/** The one message the bundle acts on, on the worker's own scope. */
const INIT_MESSAGE = "vscode.init";

/** The one-byte frames the bundle exchanges before the call protocol starts. */
const INITIALIZED = 0x01;
const READY = 0x02;
const TERMINATE = 0x03;

let sessionCount = 0;

/** What a worker delivers a message with. */
export interface WorkerMessage {
  readonly data: unknown;
}

/** The part of a `Worker` the worker transport uses. */
export interface WorkerLike {
  postMessage(message: unknown, transfer?: readonly unknown[]): void;
  addEventListener(
    type: "message",
    listener: (event: WorkerMessage) => void,
  ): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  removeEventListener(
    type: "message",
    listener: (event: WorkerMessage) => void,
  ): void;
  removeEventListener(type: "error", listener: (event: unknown) => void): void;
  terminate(): void;
}

export interface WorkerHostOptions {
  /** The worker the extension-host bundle runs in. */
  readonly worker: WorkerLike;
  /** The payload the bundle parses out of the first message on its port. */
  readonly initData: unknown;
  /**
   * Ports for the extensions that enable the proposed `ipc` API, by extension
   * identifier key.
   */
  readonly ports?: ReadonlyMap<string, MessagePortLike>;
  readonly label?: string;
}

export interface WorkerHost {
  /** Carries one extension-host call frame per message. */
  readonly channel: PortChannel;
  /** The port the worker created and handed back. */
  readonly port: MessagePortLike;
}

/**
 * Attaches the worker kind: the bundle hands back the port it created, is told
 * once to initialize, and then exchanges its readiness, the initialization
 * data and its acknowledgement over that port. Nothing is written to the port
 * before the bundle reports that it is ready.
 */
export async function attachWorkerHost({
  worker,
  initData,
  ports,
  label = "extension host worker",
}: WorkerHostOptions): Promise<WorkerHost> {
  const portMap = new Map<string, unknown>();
  const transfer: unknown[] = [];
  for (const [key, port] of ports ?? []) {
    portMap.set(key, port);
    transfer.push(port);
  }

  let channel: PortChannel | undefined;
  try {
    const port = await waitForPort(worker);
    channel = new PortChannel(port, label);
    // The bundle installs its message handler while it evaluates, which a
    // bootstrap with a top-level await finishes after the worker has started
    // taking messages, so the initialization message follows the port.
    worker.postMessage({ type: INIT_MESSAGE, data: portMap }, transfer);
    await handshake(channel, initData);
    return { channel, port };
  } catch (error) {
    channel?.close();
    worker.terminate();
    throw error;
  }
}

export interface WorkerSessionOptions extends WorkerHostOptions {
  /** Identifies the session; a worker session numbers its own when none is given. */
  readonly id?: string;
}

/** A worker session, with the transport the host core answers its calls over. */
export interface WorkerSession extends HostSession {
  readonly channel: PortChannel;
  readonly port: MessagePortLike;
}

/**
 * Attaches a worker and serves it as a session. Ending the session tells the
 * bundle to terminate over the port it created, which is the only way the
 * bundle is asked to go away: it drains and closes itself from there. A worker
 * that fails instead takes only its own session down with it.
 */
export async function startWorkerSession({
  id,
  ...options
}: WorkerSessionOptions): Promise<WorkerSession> {
  const { worker } = options;
  const { channel, port } = await attachWorkerHost(options);
  let finish: (reason: string) => void = () => {};
  const ended = new Promise<string>((resolve) => {
    finish = resolve;
  });
  let over = false;
  const onError = (event: unknown) => {
    if (over) return;
    over = true;
    worker.removeEventListener("error", onError);
    channel.close();
    worker.terminate();
    finish(workerFailure(event).message);
  };
  worker.addEventListener("error", onError);
  return {
    id: id ?? `worker-${++sessionCount}`,
    kind: "worker",
    channel,
    port,
    end: () => {
      if (over) return;
      over = true;
      worker.removeEventListener("error", onError);
      channel.send(new Uint8Array([TERMINATE]));
      channel.close();
      finish("terminated by the host");
    },
    ended,
  };
}

/** The bundle posts the port it created as the whole message. */
function waitForPort(worker: WorkerLike): Promise<MessagePortLike> {
  return new Promise((resolve, reject) => {
    const onMessage = (event: WorkerMessage) => {
      if (!isMessagePortLike(event.data)) return;
      stop();
      resolve(event.data);
    };
    const onError = (event: unknown) => {
      stop();
      reject(workerFailure(event));
    };
    const stop = () => {
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
    };
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
  });
}

function handshake(channel: PortChannel, initData: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    let awaiting: "ready" | "initialized" = "ready";
    const fail = (frame: Uint8Array) => {
      channel.offRegular(onFrame);
      reject(
        new Error(
          `${channel.label}: unexpected frame while waiting for ${awaiting}: ${[
            ...frame,
          ].join(",")}`,
        ),
      );
    };
    function onFrame(frame: Uint8Array): void {
      if (awaiting === "ready") {
        if (!isControlFrame(frame, READY)) {
          fail(frame);
          return;
        }
        awaiting = "initialized";
        channel.send(encodeUtf8(JSON.stringify(initData)));
        return;
      }
      if (!isControlFrame(frame, INITIALIZED)) {
        fail(frame);
        return;
      }
      channel.offRegular(onFrame);
      resolve();
    }
    channel.onRegular(onFrame);
  });
}

function isControlFrame(frame: Uint8Array, type: number): boolean {
  return frame.length === 1 && frame[0] === type;
}

function workerFailure(event: unknown): Error {
  const message = asObject(event)?.message;
  return new Error(
    typeof message === "string"
      ? `extension host worker failed: ${message}`
      : "extension host worker failed",
  );
}
