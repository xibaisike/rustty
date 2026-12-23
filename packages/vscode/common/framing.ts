import type { Socket } from "node:net";

const HEADER_TERMINATOR = "\r\n\r\n";

/**
 * One frame off the wire. Frames arrive from the editor, the facade and the
 * extension host, so nothing here is trusted: every field is checked where it
 * is used.
 */
export interface Frame {
  jsonrpc?: string;
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code?: number; message?: string };
}

export function encodeMessage(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  const header = Buffer.from(
    `Content-Length: ${body.length}${HEADER_TERMINATOR}`,
    "ascii",
  );
  return Buffer.concat([header, body]);
}

function contentLength(header: string): number | null {
  for (const line of header.split("\r\n")) {
    const match = /^content-length:[ \t]*(\d+)[ \t]*$/i.exec(line);
    if (match) return Number(match[1]);
  }
  return null;
}

export class MessageDecoder {
  buffer: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): Frame[] {
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const messages: Frame[] = [];
    for (;;) {
      const terminator = this.buffer.indexOf(HEADER_TERMINATOR, 0, "ascii");
      if (terminator === -1) return messages;
      const length = contentLength(
        this.buffer.subarray(0, terminator).toString("ascii"),
      );
      const start = terminator + HEADER_TERMINATOR.length;
      if (length === null) {
        this.buffer = Buffer.from(this.buffer.subarray(start));
        continue;
      }
      if (this.buffer.length < start + length) return messages;
      const body = this.buffer.subarray(start, start + length).toString("utf8");
      this.buffer = Buffer.from(this.buffer.subarray(start + length));
      messages.push(JSON.parse(body) as Frame);
    }
  }
}

export class MessageStream {
  socket: Socket;
  decoder: MessageDecoder = new MessageDecoder();
  pending: Frame[] = [];
  listener: ((message: Frame) => void) | null = null;
  closeListener: (() => void) | null = null;
  closed = false;
  handleData = (chunk: Buffer) => {
    for (const message of this.decoder.push(chunk)) this.deliver(message);
  };
  handleEnd = () => this.markClosed();

  constructor(socket: Socket) {
    this.socket = socket;
    socket.on("data", this.handleData);
    socket.on("close", this.handleEnd);
    socket.on("error", this.handleEnd);
  }

  deliver(message: Frame): void {
    if (this.listener) this.listener(message);
    else this.pending.push(message);
  }

  markClosed(): void {
    if (this.closed) return;
    this.closed = true;
    if (this.closeListener) this.closeListener();
  }

  onMessage(listener: ((message: Frame) => void) | null): void {
    this.listener = listener;
    if (!listener) return;
    const queued = this.pending;
    this.pending = [];
    for (const message of queued) listener(message);
  }

  onClose(listener: () => void): void {
    this.closeListener = listener;
    if (this.closed && listener) listener();
  }

  send(value: unknown): void {
    if (this.closed) return;
    this.socket.write(encodeMessage(value));
  }

  close(): void {
    this.socket.destroy();
    this.markClosed();
  }
}
