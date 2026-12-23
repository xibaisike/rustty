import { randomBytes, randomUUID } from "node:crypto";
import type { Socket } from "node:net";
import { createConnection } from "node:net";

import { decodeUtf8, Wire } from "@ttyx/vscode-protocol";

const TERMINATOR = "\r\n\r\n";

function authority(host: string, port: number): string {
  return host.includes(":") ? `[${host}]:${port}` : `${host}:${port}`;
}

function parseControl(bytes: Uint8Array): Record<string, unknown> {
  const text = decodeUtf8(bytes);
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    return { raw: text };
  }
}

export interface OpenWireOptions {
  host: string;
  port: number;
  label: string;
  timeoutMs?: number;
  query?: string;
}

export interface OpenedWire {
  wire: Wire;
  socket: Socket;
  statusLine: string;
  headers: string;
}

interface Upgrade {
  head: string;
  rest: Buffer;
}

export interface OpenedUpgrade {
  socket: Socket;
  statusLine: string;
  headers: string;
  /** The bytes that arrived behind the HTTP head, still unread. */
  rest: Buffer;
}

/**
 * Opens the runtime's connection and completes its HTTP upgrade, leaving the
 * socket positioned at the first protocol byte.
 */
export async function openUpgrade({
  host,
  port,
  label,
  timeoutMs = 15000,
  query = `reconnectionToken=${randomUUID()}&skipWebSocketFrames=true`,
}: OpenWireOptions): Promise<OpenedUpgrade> {
  const socket = createConnection({ host, port });
  socket.setNoDelay(true);
  const request =
    `GET /?${query} HTTP/1.1\r\n` +
    `Host: ${authority(host, port)}\r\n` +
    "Connection: Upgrade\r\n" +
    "Upgrade: websocket\r\n" +
    "Sec-WebSocket-Version: 13\r\n" +
    `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}\r\n\r\n`;
  const upgrade = await new Promise<Upgrade>((resolve, reject) => {
    let accumulated = Buffer.alloc(0);
    const finish = (settle: () => void) => {
      clearTimeout(timer);
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
      settle();
    };
    const onData = (chunk: Buffer) => {
      accumulated = accumulated.length
        ? Buffer.concat([accumulated, chunk])
        : Buffer.from(chunk);
      const index = accumulated.indexOf(TERMINATOR, 0, "ascii");
      if (index === -1) return;
      const head = accumulated
        .subarray(0, index + TERMINATOR.length)
        .toString("latin1");
      const rest = accumulated.subarray(index + TERMINATOR.length);
      finish(() => resolve({ head, rest }));
    };
    const onError = (error: Error) =>
      finish(() => reject(new Error(`${label}: ${error?.message ?? error}`)));
    const onClose = () =>
      finish(() => reject(new Error(`${label}: closed during the upgrade`)));
    const timer = setTimeout(() => {
      socket.destroy();
      finish(() => reject(new Error(`${label}: upgrade timed out`)));
    }, timeoutMs);
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.once("connect", () => socket.write(request));
  });
  const statusLine = upgrade.head.split("\r\n")[0];
  if (!/^HTTP\/1\.1 101\b/.test(statusLine)) {
    socket.destroy();
    throw new Error(`${label}: upgrade refused: ${statusLine}`);
  }
  return {
    socket,
    statusLine,
    headers: upgrade.head,
    rest: upgrade.rest,
  };
}

export async function openWire(options: OpenWireOptions): Promise<OpenedWire> {
  const { socket, statusLine, headers, rest } = await openUpgrade(options);
  const wire = new Wire(socket, options.label);
  wire.feed(rest);
  return { wire, socket, statusLine, headers };
}

export async function handshake(
  wire: Wire,
  desiredConnectionType: number,
  args: unknown,
  timeoutMs = 15000,
): Promise<Record<string, unknown>> {
  wire.sendControl({ type: "auth" });
  const sign = parseControl(await wire.next("control", timeoutMs));
  if (sign.type !== "sign")
    throw new Error(`${wire.label}: expected sign, received ${sign.type}`);
  wire.sendControl({
    type: "connectionType",
    signedData: String(sign.signedData ?? ""),
    desiredConnectionType,
    ...(args === undefined ? {} : { args }),
  });
  return parseControl(await wire.next("control", timeoutMs));
}
