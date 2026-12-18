import type { WireTransport } from "@ttyx/vscode-protocol";
import type { NodeSocketLike } from "../../src/session/node.js";
import { FakeExtensionHost } from "./extension-host-peer.js";

const INITIALIZED = 0x01;
const READY = 0x02;

type SocketEvent = "open" | "message" | "close" | "error";

/** The browser end of a forwarded leg, as the WebSocket the pipe hands over. */
class FakeNodeSocket implements NodeSocketLike {
  binaryType = "";

  #listeners: Record<SocketEvent, ((event: unknown) => void)[]> = {
    open: [],
    message: [],
    close: [],
    error: [],
  };
  #transport: WireTransport;

  constructor(transport: WireTransport) {
    this.#transport = transport;
    transport.on("data", (chunk) => {
      const copy = new Uint8Array(chunk);
      this.#emit("message", { data: copy.buffer });
    });
    transport.on("close", () => this.#emit("close", { code: 1006 }));
    transport.on("error", (error) => this.#emit("error", error));
  }

  addEventListener(type: SocketEvent, listener: (event: never) => void): void {
    this.#listeners[type].push(listener as (event: unknown) => void);
  }

  send(data: Uint8Array): void {
    this.#transport.write(data);
  }

  close(): void {
    this.#transport.destroy();
  }

  /** The socket connects. */
  open(): void {
    this.#emit("open", undefined);
  }

  /** The far end closes the connection, the way the server ends a leg. */
  closedByPeer(reason = ""): void {
    this.#emit("close", { code: 1000, reason });
  }

  /** The socket fails. */
  fail(message: string): void {
    this.#emit("error", { message });
  }

  #emit(type: SocketEvent, event: unknown): void {
    for (const listener of [...this.#listeners[type]]) listener(event);
  }
}

/**
 * The far end of a node leg: the runtime's own wire, driven the way the
 * server-side pipe drives it — the scan it performed, the extension host's
 * readiness, and the acknowledgement of whatever initialization data the
 * browser host authored.
 */
export class FakeNodeRuntime {
  readonly socket: FakeNodeSocket;
  readonly peer: FakeExtensionHost;
  /** Every regular frame the host wrote to the leg, in order. */
  readonly frames: Uint8Array[] = [];

  constructor() {
    const peer = new FakeExtensionHost();
    this.peer = peer;
    this.socket = new FakeNodeSocket(peer.hostSocket);
    peer.wire.onRegular((frame) => this.frames.push(frame));
  }

  /** The pipe's first message: what it scanned on the server. */
  scan(scan: unknown): void {
    this.peer.wire.sendControl(scan);
  }

  /** The extension host reports that it is ready. */
  ready(): void {
    this.peer.wire.send(new Uint8Array([READY]));
  }

  /** The extension host acknowledges the initialization data. */
  initialized(): void {
    this.peer.wire.send(new Uint8Array([INITIALIZED]));
  }

  /** A call the extension host makes over the leg. */
  request(nid: number, method: string, args: unknown): number {
    return this.peer.request(nid, method, args);
  }
}
