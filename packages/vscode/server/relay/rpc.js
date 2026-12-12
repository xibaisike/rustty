import { NAME_BY_NID, NID } from "./nids.js";

export { NAME_BY_NID, NID };

const REQUEST = 1;
const REQUEST_WITH_CANCELLATION = 2;
const MIXED_ARGS = 3;
const MIXED_ARGS_WITH_CANCELLATION = 4;
const ACKNOWLEDGED = 5;
const CANCEL = 6;
const REPLY_OK_EMPTY = 7;
const REPLY_OK_BUFFER = 8;
const REPLY_OK_JSON = 9;
const REPLY_OK_JSON_WITH_BUFFERS = 10;
const REPLY_ERR = 11;
const REPLY_ERR_EMPTY = 12;

function encodeRequest(type, requestId, rpcId, method, argsJson) {
  const methodBytes = Buffer.from(method, "utf8");
  const argsBytes = Buffer.from(argsJson, "utf8");
  const body = Buffer.alloc(1 + 1 + methodBytes.length + 4 + argsBytes.length);
  body.writeUInt8(rpcId, 0);
  body.writeUInt8(methodBytes.length, 1);
  methodBytes.copy(body, 2);
  body.writeUInt32BE(argsBytes.length, 2 + methodBytes.length);
  argsBytes.copy(body, 6 + methodBytes.length);
  const message = Buffer.alloc(5 + body.length);
  message.writeUInt8(type, 0);
  message.writeUInt32BE(requestId >>> 0, 1);
  body.copy(message, 5);
  return message;
}

function encodeHeaderOnly(type, requestId) {
  const message = Buffer.alloc(5);
  message.writeUInt8(type, 0);
  message.writeUInt32BE(requestId >>> 0, 1);
  return message;
}

function encodeLongStringReply(type, requestId, json) {
  const body = Buffer.from(json, "utf8");
  const message = Buffer.alloc(9 + body.length);
  message.writeUInt8(type, 0);
  message.writeUInt32BE(requestId >>> 0, 1);
  message.writeUInt32BE(body.length, 5);
  body.copy(message, 9);
  return message;
}

function encodeReplyOk(requestId, result) {
  if (result === undefined) return encodeHeaderOnly(REPLY_OK_EMPTY, requestId);
  if (Buffer.isBuffer(result)) {
    const message = Buffer.alloc(9 + result.length);
    message.writeUInt8(REPLY_OK_BUFFER, 0);
    message.writeUInt32BE(requestId >>> 0, 1);
    message.writeUInt32BE(result.length, 5);
    result.copy(message, 9);
    return message;
  }
  return encodeLongStringReply(
    REPLY_OK_JSON,
    requestId,
    JSON.stringify(result),
  );
}

function encodeReplyError(requestId, error) {
  if (error === undefined) return encodeHeaderOnly(REPLY_ERR_EMPTY, requestId);
  return encodeLongStringReply(
    REPLY_ERR,
    requestId,
    JSON.stringify({
      $isError: true,
      name: error?.name ?? "Error",
      message: error?.message ?? String(error),
      stack: error?.stack,
    }),
  );
}

export class Rpc {
  #wire;
  #nextRequestId = 0;
  #pending = new Map();
  #acknowledged = new Set();

  constructor(wire, { dispatch = () => undefined } = {}) {
    this.#wire = wire;
    this.dispatch = dispatch;
    wire.onRegular((buffer) => this.#receive(buffer));
    wire.onClose(() => {
      const error = new Error(`${wire.label}: connection closed`);
      for (const pending of this.#pending.values()) pending.reject(error);
      this.#pending.clear();
    });
  }

  call(nid, method, args, { cancellation = false, timeoutMs = 60000 } = {}) {
    const requestId = ++this.#nextRequestId;
    const key = String(requestId);
    const message = encodeRequest(
      cancellation ? REQUEST_WITH_CANCELLATION : REQUEST,
      requestId,
      nid,
      method,
      JSON.stringify(args),
    );
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(key);
        const error = new Error(
          `${NAME_BY_NID[nid] ?? nid}.${method} timed out (acknowledged=${this.#acknowledged.has(key)})`,
        );
        error.acknowledged = this.#acknowledged.has(key);
        error.method = `${NAME_BY_NID[nid] ?? nid}.${method}`;
        reject(error);
      }, timeoutMs);
      this.#pending.set(key, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#wire.send(message);
    });
  }

  #settle(requestId, settle) {
    const key = String(requestId);
    const pending = this.#pending.get(key);
    if (!pending) return;
    this.#pending.delete(key);
    settle(pending);
  }

  #receive(buffer) {
    if (buffer.length < 5) return;
    const type = buffer.readUInt8(0);
    const requestId = buffer.readUInt32BE(1);
    let offset = 5;
    if (type === ACKNOWLEDGED) {
      this.#acknowledged.add(String(requestId));
      return;
    }
    switch (type) {
      case REQUEST:
      case REQUEST_WITH_CANCELLATION:
      case MIXED_ARGS:
      case MIXED_ARGS_WITH_CANCELLATION: {
        const nid = buffer.readUInt8(offset);
        offset += 1;
        const methodLength = buffer.readUInt8(offset);
        offset += 1;
        const method = buffer.toString("utf8", offset, offset + methodLength);
        offset += methodLength;
        let args;
        if (type === REQUEST || type === REQUEST_WITH_CANCELLATION) {
          const argsLength = buffer.readUInt32BE(offset);
          offset += 4;
          args = JSON.parse(
            buffer.toString("utf8", offset, offset + argsLength),
          );
        } else {
          const count = buffer.readUInt8(offset);
          offset += 1;
          args = [];
          for (let index = 0; index < count; index++) {
            const argumentType = buffer.readUInt8(offset);
            offset += 1;
            if (argumentType === 1) {
              const length = buffer.readUInt32BE(offset);
              offset += 4;
              args.push(
                JSON.parse(buffer.toString("utf8", offset, offset + length)),
              );
              offset += length;
            } else if (argumentType === 2) {
              const length = buffer.readUInt32BE(offset);
              offset += 4;
              args.push(buffer.subarray(offset, offset + length));
              offset += length;
            } else if (argumentType === 3) {
              const bufferCount = buffer.readUInt32BE(offset);
              offset += 4;
              const jsonLength = buffer.readUInt32BE(offset);
              offset += 4;
              const json = buffer.toString("utf8", offset, offset + jsonLength);
              offset += jsonLength;
              for (let skip = 0; skip < bufferCount; skip++) {
                const length = buffer.readUInt32BE(offset);
                offset += 4 + length;
              }
              args.push(JSON.parse(json));
            } else {
              args.push(undefined);
            }
          }
        }
        this.#handleRequest(requestId, nid, method, args);
        return;
      }
      case CANCEL:
        return;
      case REPLY_OK_EMPTY:
        this.#settle(requestId, (pending) => pending.resolve(undefined));
        return;
      case REPLY_OK_BUFFER: {
        const length = buffer.readUInt32BE(offset);
        offset += 4;
        this.#settle(requestId, (pending) =>
          pending.resolve(buffer.subarray(offset, offset + length)),
        );
        return;
      }
      case REPLY_OK_JSON: {
        const length = buffer.readUInt32BE(offset);
        offset += 4;
        const json = buffer.toString("utf8", offset, offset + length);
        this.#settle(requestId, (pending) => pending.resolve(JSON.parse(json)));
        return;
      }
      case REPLY_OK_JSON_WITH_BUFFERS: {
        const bufferCount = buffer.readUInt32BE(offset);
        offset += 4;
        const jsonLength = buffer.readUInt32BE(offset);
        offset += 4;
        const json = buffer.toString("utf8", offset, offset + jsonLength);
        offset += jsonLength;
        for (let skip = 0; skip < bufferCount; skip++) {
          const length = buffer.readUInt32BE(offset);
          offset += 4 + length;
        }
        this.#settle(requestId, (pending) => pending.resolve(JSON.parse(json)));
        return;
      }
      case REPLY_ERR: {
        const length = buffer.readUInt32BE(offset);
        offset += 4;
        const payload = JSON.parse(
          buffer.toString("utf8", offset, offset + length),
        );
        this.#settle(requestId, (pending) => {
          const error = new Error(
            payload?.message ?? "extension host call failed",
          );
          if (payload?.name) error.name = payload.name;
          if (payload?.stack) error.stack = payload.stack;
          pending.reject(error);
        });
        return;
      }
      case REPLY_ERR_EMPTY:
        this.#settle(requestId, (pending) =>
          pending.reject(new Error("extension host call failed")),
        );
        return;
      default:
        return;
    }
  }

  #handleRequest(requestId, nid, method, args) {
    // The extension host expects an acknowledgement before the reply.
    this.#wire.send(encodeHeaderOnly(ACKNOWLEDGED, requestId));
    Promise.resolve()
      .then(() => this.dispatch(nid, method, args))
      .then(
        (result) => this.#wire.send(encodeReplyOk(requestId, result)),
        (error) => this.#wire.send(encodeReplyError(requestId, error)),
      );
  }
}
