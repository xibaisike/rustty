import { asObject, decodeUtf8 } from "@ttyx/vscode-protocol";
import type { WorkerLike, WorkerMessage } from "../../src/session/worker.js";

const INITIALIZED = 0x01;
const READY = 0x02;
const TERMINATE = 0x03;

export interface FakeWorkerOptions {
  /** Messages the worker posts to the host before it hands back its port. */
  readonly beforePort?: readonly unknown[];
  /** Frames the worker writes to the port right after it acknowledges. */
  readonly afterInitialized?: readonly Uint8Array[];
}

function isInitMessage(message: unknown): boolean {
  const record = asObject(message);
  return record?.type === "vscode.init" && record.data instanceof Map;
}

/**
 * The worker side of the bundle's bootstrap: it hands back the port it created
 * without being asked, reports readiness only once the host has initialized it,
 * and takes the first frame on the port as the initialization data.
 */
export class FakeWorker implements WorkerLike {
  /** Every message the host posted to the worker's own scope, in order. */
  readonly posted: { message: unknown; transfer: readonly unknown[] }[] = [];
  /** Every frame the host wrote to the port, in order. */
  readonly hostFrames: Uint8Array[] = [];
  /** The bootstrap steps in the order they happened. */
  readonly log: string[] = [];
  /** What the bundle parsed out of the first frame on the port. */
  initData: unknown = null;
  /** Whether the host told the bundle to terminate. */
  terminated = false;
  terminateCalls = 0;

  #listeners: Record<"message" | "error", ((event: never) => void)[]> = {
    message: [],
    error: [],
  };
  #channel = new MessageChannel();
  #afterInitialized: readonly Uint8Array[];
  #initialized = false;

  constructor({
    beforePort = [],
    afterInitialized = [],
  }: FakeWorkerOptions = {}) {
    const port = this.#channel.port1;
    port.addEventListener("message", (event) => this.#receive(event.data));
    port.start();
    this.#afterInitialized = afterInitialized;
    // The bundle creates its channel while its script evaluates, so the port
    // reaches the host before the host has said anything.
    queueMicrotask(() => {
      for (const message of beforePort) this.#emitMessage(message);
      this.log.push("port");
      this.#emitMessage(this.#channel.port2);
    });
  }

  /** The port the bundle keeps for itself. */
  get port(): MessagePort {
    return this.#channel.port1;
  }

  /** The port the bundle hands back to the host. */
  get handedBack(): MessagePort {
    return this.#channel.port2;
  }

  postMessage(message: unknown, transfer: readonly unknown[] = []): void {
    this.posted.push({ message, transfer });
    this.log.push("init");
    // The bundle drops anything that is not its initialization message.
    if (!isInitMessage(message)) return;
    this.log.push("ready");
    this.#write(new Uint8Array([READY]));
  }

  addEventListener(
    type: "message",
    listener: (event: WorkerMessage) => void,
  ): void;
  addEventListener(type: "error", listener: (event: unknown) => void): void;
  addEventListener(
    type: "message" | "error",
    listener: (event: never) => void,
  ): void {
    this.#listeners[type].push(listener);
  }

  removeEventListener(
    type: "message",
    listener: (event: WorkerMessage) => void,
  ): void;
  removeEventListener(type: "error", listener: (event: unknown) => void): void;
  removeEventListener(
    type: "message" | "error",
    listener: (event: never) => void,
  ): void {
    const listeners = this.#listeners[type];
    const index = listeners.indexOf(listener);
    if (index >= 0) listeners.splice(index, 1);
  }

  terminate(): void {
    this.terminateCalls += 1;
    this.dispose();
  }

  /** The worker goes away, ports included. */
  dispose(): void {
    this.#channel.port1.close();
    this.#channel.port2.close();
  }

  /** The worker fails instead of handing back a port. */
  fail(message: string): void {
    for (const listener of [...this.#listeners.error]) {
      (listener as (event: unknown) => void)({ message });
    }
  }

  #emitMessage(data: unknown): void {
    for (const listener of [...this.#listeners.message]) {
      (listener as (event: WorkerMessage) => void)({ data });
    }
  }

  /** A frame the bundle writes to the port once the handshake is over. */
  send(frame: Uint8Array): void {
    this.#write(frame);
  }

  #write(frame: Uint8Array): void {
    // A terminating bundle stops writing to its port.
    if (this.terminated) return;
    const buffer = new Uint8Array(frame).buffer;
    this.#channel.port1.postMessage(buffer, [buffer]);
  }

  #receive(data: unknown): void {
    if (!(data instanceof ArrayBuffer)) return;
    const frame = new Uint8Array(data);
    this.hostFrames.push(frame);
    this.log.push("host-frame");
    if (frame.length === 1 && frame[0] === TERMINATE) {
      this.terminated = true;
      this.log.push("terminate");
      return;
    }
    if (this.#initialized) return;
    this.#initialized = true;
    this.initData = JSON.parse(decodeUtf8(frame));
    this.log.push("initialized");
    this.#write(new Uint8Array([INITIALIZED]));
    for (const next of this.#afterInitialized) this.#write(next);
  }
}
