import { asObject, type RpcChannel } from "@ttyx/vscode-protocol";

/** What a port delivers a message with. */
export interface PortMessage {
  readonly data: unknown;
}

/** The part of a `MessagePort` the worker transport uses. */
export interface MessagePortLike {
  addEventListener(
    type: "message",
    listener: (event: PortMessage) => void,
  ): void;
  postMessage(message: unknown, transfer?: readonly unknown[]): void;
  start?(): void;
  close(): void;
}

export function isMessagePortLike(value: unknown): value is MessagePortLike {
  const port = asObject(value);
  return (
    typeof port?.postMessage === "function" &&
    typeof port?.addEventListener === "function" &&
    typeof port?.close === "function"
  );
}

/**
 * Carries one extension-host call frame per message over a message port. The
 * worker bundle sends every frame as a transferable `ArrayBuffer` and reads
 * nothing else, so anything that is not one is dropped the way the bundle
 * drops it.
 */
export class PortChannel implements RpcChannel {
  #port: MessagePortLike;
  #label: string;
  #handlers: ((data: Uint8Array) => void)[] = [];
  #queued: Uint8Array[] = [];
  #closeHandlers: (() => void)[] = [];
  #outgoingId = 0;
  #closed = false;

  constructor(port: MessagePortLike, label: string) {
    this.#port = port;
    this.#label = label;
    port.addEventListener("message", (event) => this.#receive(event.data));
    port.start?.();
  }

  get label(): string {
    return this.#label;
  }

  onRegular(handler: (data: Uint8Array) => void): void {
    this.#handlers.push(handler);
    for (const data of this.#queued.splice(0)) handler(data);
  }

  offRegular(handler: (data: Uint8Array) => void): void {
    const index = this.#handlers.indexOf(handler);
    if (index >= 0) this.#handlers.splice(index, 1);
  }

  onClose(handler: () => void): void {
    if (this.#closed) handler();
    else this.#closeHandlers.push(handler);
  }

  send(payload: Uint8Array): number {
    if (this.#closed) return 0;
    // The bundle reads the frame from the buffer it was transferred, so the
    // buffer has to cover the frame and nothing else.
    const frame = new Uint8Array(payload.length);
    frame.set(payload);
    const buffer = frame.buffer as ArrayBuffer;
    this.#port.postMessage(buffer, [buffer]);
    return ++this.#outgoingId;
  }

  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#port.close();
    for (const handler of this.#closeHandlers.splice(0)) handler();
  }

  #receive(data: unknown): void {
    if (this.#closed || !(data instanceof ArrayBuffer)) return;
    const frame = new Uint8Array(data);
    // A consumer that has not attached yet still gets every frame.
    if (this.#handlers.length === 0) this.#queued.push(frame);
    for (const handler of this.#handlers) handler(frame);
  }
}
