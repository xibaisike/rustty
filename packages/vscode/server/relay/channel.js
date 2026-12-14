// Channel IPC encoding used on the management connection.
const DATA_TYPE = Object.freeze({
  Undefined: 0,
  String: 1,
  Buffer: 2,
  VSBuffer: 3,
  Array: 4,
  Object: 5,
  Int: 6,
});

function writeVariableLength(chunks, value) {
  if (value === 0) {
    chunks.push(Buffer.from([0]));
    return;
  }
  const bytes = [];
  for (let rest = value; rest !== 0; rest = rest >>> 7) {
    bytes.push(rest & 127);
    if (rest >>> 7 > 0) bytes[bytes.length - 1] |= 128;
  }
  chunks.push(Buffer.from(bytes));
}

function readVariableLength(buffer, state) {
  let value = 0;
  let shift = 0;
  for (;;) {
    const byte = buffer.readUInt8(state.position++);
    value |= (byte & 127) << shift;
    shift += 7;
    if (!(byte & 128)) break;
  }
  return value >>> 0;
}

export function serialize(value, chunks = []) {
  if (value === undefined) {
    chunks.push(Buffer.from([DATA_TYPE.Undefined]));
  } else if (typeof value === "string") {
    const body = Buffer.from(value, "utf8");
    chunks.push(Buffer.from([DATA_TYPE.String]));
    writeVariableLength(chunks, body.length);
    chunks.push(body);
  } else if (Buffer.isBuffer(value)) {
    chunks.push(Buffer.from([DATA_TYPE.Buffer]));
    writeVariableLength(chunks, value.length);
    chunks.push(value);
  } else if (Array.isArray(value)) {
    chunks.push(Buffer.from([DATA_TYPE.Array]));
    writeVariableLength(chunks, value.length);
    for (const element of value) serialize(element, chunks);
  } else if (typeof value === "number" && (value | 0) === value) {
    chunks.push(Buffer.from([DATA_TYPE.Int]));
    writeVariableLength(chunks, value);
  } else {
    const body = Buffer.from(JSON.stringify(value), "utf8");
    chunks.push(Buffer.from([DATA_TYPE.Object]));
    writeVariableLength(chunks, body.length);
    chunks.push(body);
  }
  return Buffer.concat(chunks);
}

export function deserialize(buffer, state) {
  const type = buffer.readUInt8(state.position);
  state.position += 1;
  switch (type) {
    case DATA_TYPE.Undefined:
      return undefined;
    case DATA_TYPE.String: {
      const length = readVariableLength(buffer, state);
      const text = buffer.toString(
        "utf8",
        state.position,
        state.position + length,
      );
      state.position += length;
      return text;
    }
    case DATA_TYPE.Buffer:
    case DATA_TYPE.VSBuffer: {
      const length = readVariableLength(buffer, state);
      const body = buffer.subarray(state.position, state.position + length);
      state.position += length;
      return body;
    }
    case DATA_TYPE.Array: {
      const length = readVariableLength(buffer, state);
      const items = [];
      for (let index = 0; index < length; index++)
        items.push(deserialize(buffer, state));
      return items;
    }
    case DATA_TYPE.Object: {
      const length = readVariableLength(buffer, state);
      const text = buffer.toString(
        "utf8",
        state.position,
        state.position + length,
      );
      state.position += length;
      return JSON.parse(text);
    }
    case DATA_TYPE.Int:
      return readVariableLength(buffer, state);
    default:
      throw new Error(`Unknown channel data type ${type}`);
  }
}

export function decodeMessage(buffer) {
  const state = { position: 0 };
  const header = deserialize(buffer, state);
  const body = deserialize(buffer, state);
  return { header, body };
}

export class ChannelClient {
  #wire;
  #label;
  #nextId = 0;
  #pending = new Map();
  #initialized;
  #resolveInitialized;
  #rejectInitialized;

  constructor(wire, label) {
    this.#wire = wire;
    this.#label = label;
    this.inbound = [];
    this.#initialized = new Promise((resolve, reject) => {
      this.#resolveInitialized = resolve;
      this.#rejectInitialized = reject;
    });
    this.#initialized.catch(() => {});
    wire.onRegular((buffer) => this.#receive(buffer));
    wire.onClose(() =>
      this.#rejectInitialized(new Error(`${label}: connection closed`)),
    );
  }

  get initialized() {
    return this.#initialized;
  }

  call(channelName, name, argument, timeoutMs = 30000) {
    const id = ++this.#nextId;
    const payload = Buffer.concat([
      serialize([100, id, channelName, name]),
      serialize(argument),
    ]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`${this.#label}: ${channelName}.${name} timed out`));
      }, timeoutMs);
      this.#pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.#wire.send(payload);
    });
  }

  #receive(buffer) {
    let message;
    try {
      message = decodeMessage(buffer);
    } catch (error) {
      this.inbound.push({ undecodable: error?.message });
      return;
    }
    const { header, body } = message;
    if (!Array.isArray(header)) {
      this.inbound.push({ header, body });
      return;
    }
    if (header[0] === 200) {
      this.#resolveInitialized(header);
      return;
    }
    if (header[0] === 201 || header[0] === 202 || header[0] === 203) {
      const pending = this.#pending.get(header[1]);
      if (!pending) return;
      this.#pending.delete(header[1]);
      if (header[0] === 201) {
        pending.resolve(body);
        return;
      }
      const error = new Error(body?.message ?? "channel call failed");
      if (body?.name) error.name = body.name;
      if (body?.stack)
        error.stack = Array.isArray(body.stack)
          ? body.stack.join("\n")
          : body.stack;
      pending.reject(error);
      return;
    }
    this.inbound.push({ header, body });
  }
}
