// PersistentProtocol framing used by the VS Code remote agent for both the
// management and the extension host connections.
import {
  allocate,
  concat,
  copyBytes,
  encodeUtf8,
  readU8,
  readU32BE,
  writeU8,
  writeU32BE,
} from "./bytes.js";

const MESSAGE = Object.freeze({
  None: 0,
  Regular: 1,
  Control: 2,
  Ack: 3,
  Disconnect: 5,
  ReplayRequest: 6,
  Pause: 7,
  Resume: 8,
  KeepAlive: 9,
});

const HEADER_LENGTH = 13;
const KEEP_ALIVE_INTERVAL = 5000;
const EMPTY = allocate(0);

type QueueKind = "regular" | "control";
const QUEUE_KINDS: readonly QueueKind[] = ["regular", "control"];

/** The connection a wire frames over: a node socket, or any byte channel. */
export interface WireTransport {
  on(event: "data", listener: (chunk: Uint8Array) => void): unknown;
  on(event: "close", listener: () => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
  write(chunk: Uint8Array): unknown;
  destroy(): unknown;
}

interface OutgoingMessage {
  type: number;
  id: number;
  ack: number;
  data: Uint8Array;
}

interface Waiter {
  resolve: (value: Uint8Array) => void;
  reject: (error: Error) => void;
}

export class Wire {
  #socket: WireTransport;
  #label: string;
  #buffer = allocate(0);
  #outgoingId = 0;
  #incomingId = 0;
  #lastAckSent = 0;
  #outgoingAck = 0;
  #unacked: OutgoingMessage[] = [];
  #paused = false;
  #pending: OutgoingMessage[] = [];
  #queues: Record<QueueKind, Uint8Array[]> = { regular: [], control: [] };
  #waiters: Record<QueueKind, Waiter[]> = { regular: [], control: [] };
  #regularHandlers: ((data: Uint8Array) => void)[] = [];
  #closeHandlers: (() => void)[] = [];
  #keepAlive: ReturnType<typeof setInterval> | null = null;
  #closed = false;

  constructor(
    socket: WireTransport,
    label: string,
    { keepAliveMs = KEEP_ALIVE_INTERVAL }: { keepAliveMs?: number } = {},
  ) {
    this.#socket = socket;
    this.#label = label;
    socket.on("data", (chunk: Uint8Array) => this.#receive(chunk));
    socket.on("close", () => this.#finish(`${label}: connection closed`));
    socket.on("error", (error: Error) =>
      this.#finish(`${label}: ${error?.message ?? error}`),
    );
    if (keepAliveMs > 0) {
      const timer = setInterval(() => {
        this.#write({
          type: MESSAGE.KeepAlive,
          id: 0,
          ack: this.#incomingId,
          data: EMPTY,
        });
      }, keepAliveMs);
      (timer as { unref?: () => void }).unref?.();
      this.#keepAlive = timer;
    }
  }

  get closed(): boolean {
    return this.#closed;
  }

  get label(): string {
    return this.#label;
  }

  onRegular(handler: (data: Uint8Array) => void): void {
    this.#regularHandlers.push(handler);
    for (const data of this.#queues.regular.splice(0)) handler(data);
  }

  onClose(handler: () => void): void {
    if (this.#closed) handler();
    else this.#closeHandlers.push(handler);
  }

  feed(chunk: Uint8Array): void {
    if (chunk?.length) this.#receive(chunk);
  }

  next(kind: QueueKind, timeoutMs = 30000): Promise<Uint8Array> {
    const queued = this.#queues[kind];
    if (queued.length) return Promise.resolve(queued.shift() as Uint8Array);
    return new Promise<Uint8Array>((resolve, reject) => {
      const waiter: Waiter = {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      const timer = setTimeout(() => {
        const index = this.#waiters[kind].indexOf(waiter);
        if (index >= 0) this.#waiters[kind].splice(index, 1);
        reject(new Error(`${this.#label}: timed out waiting for ${kind}`));
      }, timeoutMs);
      this.#waiters[kind].push(waiter);
    });
  }

  send(payload: Uint8Array): number {
    if (this.#closed) return 0;
    const id = ++this.#outgoingId;
    const message: OutgoingMessage = {
      type: MESSAGE.Regular,
      id,
      ack: this.#incomingId,
      data: payload,
    };
    this.#unacked.push(message);
    this.#write(message);
    return id;
  }

  sendControl(value: unknown): void {
    if (this.#closed) return;
    this.#write({
      type: MESSAGE.Control,
      id: 0,
      ack: 0,
      data: encodeUtf8(JSON.stringify(value)),
    });
  }

  sendDisconnect(): void {
    if (this.#closed) return;
    this.#write({ type: MESSAGE.Disconnect, id: 0, ack: 0, data: EMPTY });
  }

  pause(): void {
    this.#write({ type: MESSAGE.Pause, id: 0, ack: 0, data: EMPTY });
  }

  resume(): void {
    this.#write({ type: MESSAGE.Resume, id: 0, ack: 0, data: EMPTY });
    this.#paused = false;
    for (const message of this.#pending.splice(0)) this.#write(message);
  }

  dispose(): void {
    if (this.#keepAlive) clearInterval(this.#keepAlive);
    this.#keepAlive = null;
    this.#finish(`${this.#label}: disposed`);
    this.#socket.destroy();
  }

  #write(message: OutgoingMessage): void {
    if (this.#closed) return;
    if (this.#paused) {
      this.#pending.push(message);
      return;
    }
    const header = allocate(HEADER_LENGTH);
    writeU8(header, 0, message.type);
    writeU32BE(header, 1, message.id >>> 0);
    writeU32BE(header, 5, message.ack >>> 0);
    writeU32BE(header, 9, message.data.length);
    this.#socket.write(concat([header, message.data]));
  }

  #receive(chunk: Uint8Array): void {
    if (this.#closed) return;
    this.#buffer = this.#buffer.length
      ? concat([this.#buffer, chunk])
      : copyBytes(chunk);
    while (this.#buffer.length >= HEADER_LENGTH) {
      const length = readU32BE(this.#buffer, 9);
      if (this.#buffer.length < HEADER_LENGTH + length) return;
      const type = readU8(this.#buffer, 0);
      const id = readU32BE(this.#buffer, 1);
      const ack = readU32BE(this.#buffer, 5);
      const data = copyBytes(
        this.#buffer.subarray(HEADER_LENGTH, HEADER_LENGTH + length),
      );
      this.#buffer = this.#buffer.subarray(HEADER_LENGTH + length);
      this.#handle(type, id, ack, data);
      if (this.#closed) return;
    }
  }

  #handle(type: number, id: number, ack: number, data: Uint8Array): void {
    if (ack > this.#outgoingAck) {
      this.#outgoingAck = ack;
      while (this.#unacked.length && this.#unacked[0].id <= ack)
        this.#unacked.shift();
    }
    switch (type) {
      case MESSAGE.Regular: {
        if (id <= this.#incomingId) return;
        if (id !== this.#incomingId + 1) {
          this.#write({
            type: MESSAGE.ReplayRequest,
            id: 0,
            ack: 0,
            data: EMPTY,
          });
          for (const message of this.#unacked) this.#write(message);
          return;
        }
        this.#incomingId = id;
        if (this.#incomingId > this.#lastAckSent) {
          this.#lastAckSent = this.#incomingId;
          this.#write({
            type: MESSAGE.Ack,
            id: 0,
            ack: this.#incomingId,
            data: EMPTY,
          });
        }
        const waiter = this.#waiters.regular.shift();
        if (waiter) waiter.resolve(data);
        // Once a consumer owns the stream, only that consumer keeps messages.
        else if (this.#regularHandlers.length === 0)
          this.#queues.regular.push(data);
        for (const handler of this.#regularHandlers) handler(data);
        return;
      }
      case MESSAGE.Control: {
        const waiter = this.#waiters.control.shift();
        if (waiter) waiter.resolve(data);
        else this.#queues.control.push(data);
        return;
      }
      case MESSAGE.Ack:
      case MESSAGE.KeepAlive:
        return;
      case MESSAGE.Disconnect:
        this.#finish(`${this.#label}: peer disconnected`);
        return;
      case MESSAGE.ReplayRequest:
        for (const message of this.#unacked) this.#write(message);
        return;
      case MESSAGE.Pause:
        this.#paused = true;
        return;
      case MESSAGE.Resume:
        this.#paused = false;
        for (const message of this.#pending.splice(0)) this.#write(message);
        return;
      default:
        return;
    }
  }

  #finish(reason: string): void {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#keepAlive) clearInterval(this.#keepAlive);
    this.#keepAlive = null;
    const error = new Error(reason);
    for (const kind of QUEUE_KINDS) {
      for (const waiter of this.#waiters[kind].splice(0)) waiter.reject(error);
    }
    for (const handler of this.#closeHandlers.splice(0)) handler();
  }
}
