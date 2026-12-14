// PersistentProtocol framing used by the VS Code remote agent for both the
// management and the extension host connections.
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
const EMPTY = Buffer.alloc(0);

export class Wire {
  #socket;
  #label;
  #buffer = Buffer.alloc(0);
  #outgoingId = 0;
  #incomingId = 0;
  #lastAckSent = 0;
  #outgoingAck = 0;
  #unacked = [];
  #paused = false;
  #pending = [];
  #queues = { regular: [], control: [] };
  #waiters = { regular: [], control: [] };
  #regularHandlers = [];
  #closeHandlers = [];
  #keepAlive = null;
  #closed = false;

  constructor(socket, label, { keepAliveMs = KEEP_ALIVE_INTERVAL } = {}) {
    this.#socket = socket;
    this.#label = label;
    socket.on("data", (chunk) => this.#receive(chunk));
    socket.on("close", () => this.#finish(`${label}: connection closed`));
    socket.on("error", (error) =>
      this.#finish(`${label}: ${error?.message ?? error}`),
    );
    if (keepAliveMs > 0) {
      this.#keepAlive = setInterval(() => {
        this.#write({
          type: MESSAGE.KeepAlive,
          id: 0,
          ack: this.#incomingId,
          data: EMPTY,
        });
      }, keepAliveMs);
      this.#keepAlive.unref?.();
    }
  }

  get closed() {
    return this.#closed;
  }

  get label() {
    return this.#label;
  }

  onRegular(handler) {
    this.#regularHandlers.push(handler);
    for (const data of this.#queues.regular.splice(0)) handler(data);
  }

  onClose(handler) {
    if (this.#closed) handler();
    else this.#closeHandlers.push(handler);
  }

  feed(chunk) {
    if (chunk?.length) this.#receive(chunk);
  }

  next(kind, timeoutMs = 30000) {
    const queued = this.#queues[kind];
    if (queued.length) return Promise.resolve(queued.shift());
    return new Promise((resolve, reject) => {
      const waiter = {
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

  send(payload) {
    if (this.#closed) return 0;
    const id = ++this.#outgoingId;
    const message = {
      type: MESSAGE.Regular,
      id,
      ack: this.#incomingId,
      data: payload,
    };
    this.#unacked.push(message);
    this.#write(message);
    return id;
  }

  sendControl(value) {
    if (this.#closed) return;
    this.#write({
      type: MESSAGE.Control,
      id: 0,
      ack: 0,
      data: Buffer.from(JSON.stringify(value), "utf8"),
    });
  }

  sendDisconnect() {
    if (this.#closed) return;
    this.#write({ type: MESSAGE.Disconnect, id: 0, ack: 0, data: EMPTY });
  }

  pause() {
    this.#write({ type: MESSAGE.Pause, id: 0, ack: 0, data: EMPTY });
  }

  resume() {
    this.#write({ type: MESSAGE.Resume, id: 0, ack: 0, data: EMPTY });
    this.#paused = false;
    for (const message of this.#pending.splice(0)) this.#write(message);
  }

  dispose() {
    if (this.#keepAlive) clearInterval(this.#keepAlive);
    this.#keepAlive = null;
    this.#finish(`${this.#label}: disposed`);
    this.#socket.destroy();
  }

  #write(message) {
    if (this.#closed) return;
    if (this.#paused) {
      this.#pending.push(message);
      return;
    }
    const header = Buffer.alloc(HEADER_LENGTH);
    header.writeUInt8(message.type, 0);
    header.writeUInt32BE(message.id >>> 0, 1);
    header.writeUInt32BE(message.ack >>> 0, 5);
    header.writeUInt32BE(message.data.length, 9);
    this.#socket.write(Buffer.concat([header, message.data]));
  }

  #receive(chunk) {
    if (this.#closed) return;
    this.#buffer = this.#buffer.length
      ? Buffer.concat([this.#buffer, chunk])
      : Buffer.from(chunk);
    while (this.#buffer.length >= HEADER_LENGTH) {
      const length = this.#buffer.readUInt32BE(9);
      if (this.#buffer.length < HEADER_LENGTH + length) return;
      const type = this.#buffer.readUInt8(0);
      const id = this.#buffer.readUInt32BE(1);
      const ack = this.#buffer.readUInt32BE(5);
      const data = Buffer.from(
        this.#buffer.subarray(HEADER_LENGTH, HEADER_LENGTH + length),
      );
      this.#buffer = this.#buffer.subarray(HEADER_LENGTH + length);
      this.#handle(type, id, ack, data);
      if (this.#closed) return;
    }
  }

  #handle(type, id, ack, data) {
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

  #finish(reason) {
    if (this.#closed) return;
    this.#closed = true;
    if (this.#keepAlive) clearInterval(this.#keepAlive);
    this.#keepAlive = null;
    const error = new Error(reason);
    for (const kind of Object.keys(this.#waiters)) {
      for (const waiter of this.#waiters[kind].splice(0)) waiter.reject(error);
    }
    for (const handler of this.#closeHandlers.splice(0)) handler();
  }
}
