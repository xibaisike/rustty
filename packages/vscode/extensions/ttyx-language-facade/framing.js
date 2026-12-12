"use strict";

const HEADER_TERMINATOR = "\r\n\r\n";

function encodeMessage(value) {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  const header = Buffer.from(
    `Content-Length: ${body.length}${HEADER_TERMINATOR}`,
    "ascii",
  );
  return Buffer.concat([header, body]);
}

function contentLength(header) {
  for (const line of header.split("\r\n")) {
    const match = /^content-length:[ \t]*(\d+)[ \t]*$/i.exec(line);
    if (match) return Number(match[1]);
  }
  return null;
}

class MessageDecoder {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer =
      this.buffer.length === 0 ? chunk : Buffer.concat([this.buffer, chunk]);
    const messages = [];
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
      messages.push(JSON.parse(body));
    }
  }
}

class MessageStream {
  constructor(socket) {
    this.socket = socket;
    this.decoder = new MessageDecoder();
    this.pending = [];
    this.listener = null;
    this.closeListener = null;
    this.closed = false;
    this.handleData = (chunk) => {
      for (const message of this.decoder.push(chunk)) this.deliver(message);
    };
    this.handleEnd = () => this.markClosed();
    socket.on("data", this.handleData);
    socket.on("close", this.handleEnd);
    socket.on("error", this.handleEnd);
  }

  deliver(message) {
    if (this.listener) this.listener(message);
    else this.pending.push(message);
  }

  markClosed() {
    if (this.closed) return;
    this.closed = true;
    if (this.closeListener) this.closeListener();
  }

  onMessage(listener) {
    this.listener = listener;
    if (!listener) return;
    const queued = this.pending;
    this.pending = [];
    for (const message of queued) listener(message);
  }

  onClose(listener) {
    this.closeListener = listener;
    if (this.closed && listener) listener();
  }

  send(value) {
    if (this.closed) return;
    this.socket.write(encodeMessage(value));
  }

  close() {
    this.socket.destroy();
    this.markClosed();
  }
}

module.exports = { MessageDecoder, MessageStream, encodeMessage };
