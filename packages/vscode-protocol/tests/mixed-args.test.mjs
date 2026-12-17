import assert from "node:assert/strict";
import test from "node:test";

import { NID, Rpc, SerializableObjectWithBuffers } from "../src/index.js";

const REQUEST = 1;
const MIXED_ARGS = 3;
const MIXED_ARGS_WITH_CANCELLATION = 4;
const REPLY_OK_JSON_WITH_BUFFERS = 10;

const readU8 = (bytes, offset) => bytes[offset];
const readU32 = (bytes, offset) =>
  ((bytes[offset] << 24) |
    (bytes[offset + 1] << 16) |
    (bytes[offset + 2] << 8) |
    bytes[offset + 3]) >>>
  0;
const text = (bytes, start, end) =>
  new TextDecoder().decode(bytes.subarray(start, end));

/** A channel that keeps what the rpc sends and delivers what a test hands it. */
function fakeChannel() {
  const sent = [];
  let regular = () => {};
  return {
    label: "test",
    sent,
    onRegular(handler) {
      regular = handler;
    },
    onClose() {},
    send(payload) {
      sent.push(payload);
      return payload.length;
    },
    deliver(payload) {
      regular(payload);
    },
  };
}

/**
 * Reads a request the way the runtime's own reader does, independently of the
 * package's decoder: the argument kinds, in the order the frame carries them.
 */
function readRequest(frame) {
  const nid = readU8(frame, 5);
  const methodLength = readU8(frame, 6);
  const method = text(frame, 7, 7 + methodLength);
  let offset = 7 + methodLength;
  if (frame[0] === REQUEST) {
    const length = readU32(frame, offset);
    offset += 4;
    return {
      nid,
      method,
      args: JSON.parse(text(frame, offset, offset + length)),
    };
  }
  const count = readU8(frame, offset);
  offset += 1;
  const args = [];
  for (let index = 0; index < count; index++) {
    const kind = readU8(frame, offset);
    offset += 1;
    if (kind === 1) {
      const length = readU32(frame, offset);
      offset += 4;
      args.push(JSON.parse(text(frame, offset, offset + length)));
      offset += length;
    } else if (kind === 2) {
      const length = readU32(frame, offset);
      offset += 4;
      args.push(frame.subarray(offset, offset + length));
      offset += length;
    } else if (kind === 3) {
      const bufferCount = readU32(frame, offset);
      offset += 4;
      const jsonLength = readU32(frame, offset);
      offset += 4;
      const json = text(frame, offset, offset + jsonLength);
      offset += jsonLength;
      const buffers = [];
      for (let skip = 0; skip < bufferCount; skip++) {
        const length = readU32(frame, offset);
        offset += 4;
        buffers.push(frame.subarray(offset, offset + length));
        offset += length;
      }
      args.push(
        new SerializableObjectWithBuffers(
          JSON.parse(json, (_key, value) => {
            const ref = value?.$$ref$$;
            return typeof ref === "number" ? buffers[ref] : value;
          }),
        ),
      );
    } else {
      args.push(undefined);
    }
  }
  return { nid, method, args };
}

/** A mixed-args request, written the way the runtime writes one. */
function mixedRequest(type, requestId, nid, method, args) {
  const methodBytes = new TextEncoder().encode(method);
  const parts = [];
  let length = 3 + methodBytes.length;
  for (const arg of args) {
    let part;
    if (arg === undefined) {
      part = new Uint8Array([4]);
    } else if (arg instanceof Uint8Array) {
      part = new Uint8Array(5 + arg.length);
      part[0] = 2;
      new DataView(part.buffer).setUint32(1, arg.length);
      part.set(arg, 5);
    } else if (arg instanceof SerializableObjectWithBuffers) {
      const buffers = [];
      const json = JSON.stringify(arg.value, (_key, item) => {
        if (item === undefined) return { $$ref$$: -1 };
        if (item instanceof Uint8Array) {
          return { $$ref$$: buffers.push(item) - 1 };
        }
        return item;
      });
      const body = new TextEncoder().encode(json);
      let size = 9 + body.length;
      for (const buffer of buffers) size += 4 + buffer.length;
      part = new Uint8Array(size);
      part[0] = 3;
      const view = new DataView(part.buffer);
      view.setUint32(1, buffers.length);
      view.setUint32(5, body.length);
      part.set(body, 9);
      let offset = 9 + body.length;
      for (const buffer of buffers) {
        view.setUint32(offset, buffer.length);
        part.set(buffer, offset + 4);
        offset += 4 + buffer.length;
      }
    } else {
      const body = new TextEncoder().encode(JSON.stringify(arg));
      part = new Uint8Array(5 + body.length);
      part[0] = 1;
      new DataView(part.buffer).setUint32(1, body.length);
      part.set(body, 5);
    }
    parts.push(part);
    length += part.length;
  }
  const frame = new Uint8Array(5 + length);
  frame[0] = type;
  new DataView(frame.buffer).setUint32(1, requestId);
  frame[5] = nid;
  frame[6] = methodBytes.length;
  frame.set(methodBytes, 7);
  frame[7 + methodBytes.length] = args.length;
  let offset = 8 + methodBytes.length;
  for (const part of parts) {
    frame.set(part, offset);
    offset += part.length;
  }
  return frame;
}

test("a call whose arguments are all JSON is sent as a JSON request", () => {
  const channel = fakeChannel();
  const rpc = new Rpc(channel);

  void rpc
    .call(
      NID.ExtHostCommands,
      "$executeContributedCommand",
      ["pub.ext.run", 1],
      { timeoutMs: 1 },
    )
    .catch(() => undefined);

  assert.equal(channel.sent[0][0], REQUEST);
  assert.deepEqual(readRequest(channel.sent[0]), {
    nid: NID.ExtHostCommands,
    method: "$executeContributedCommand",
    args: ["pub.ext.run", 1],
  });
});

test("a call whose arguments carry bytes or nothing is sent as mixed arguments", () => {
  const channel = fakeChannel();
  const rpc = new Rpc(channel);

  void rpc
    .call(
      NID.ExtHostCommands,
      "$executeContributedCommand",
      [
        "pub.ext.run",
        new Uint8Array([1, 2, 3]),
        undefined,
        new SerializableObjectWithBuffers({
          text: "hi",
          bytes: new Uint8Array([9]),
          missing: undefined,
        }),
      ],
      { timeoutMs: 1 },
    )
    .catch(() => undefined);

  const frame = channel.sent[0];
  assert.equal(frame[0], MIXED_ARGS);
  const request = readRequest(frame);
  assert.equal(request.nid, NID.ExtHostCommands);
  assert.equal(request.method, "$executeContributedCommand");
  assert.equal(request.args.length, 4);
  assert.equal(request.args[0], "pub.ext.run");
  assert.deepEqual([...request.args[1]], [1, 2, 3]);
  assert.equal(request.args[2], undefined);
  assert.ok(request.args[3] instanceof SerializableObjectWithBuffers);
  assert.equal(request.args[3].value.text, "hi");
  assert.deepEqual([...request.args[3].value.bytes], [9]);
  assert.equal("missing" in request.args[3].value, false);
});

test("a cancellable call with mixed arguments asks for cancellation", () => {
  const channel = fakeChannel();
  const rpc = new Rpc(channel);

  void rpc
    .call(
      NID.ExtHostCommands,
      "$executeContributedCommand",
      ["pub.ext.run", new Uint8Array([1])],
      { cancellation: true, timeoutMs: 1 },
    )
    .catch(() => undefined);

  assert.equal(channel.sent[0][0], MIXED_ARGS_WITH_CANCELLATION);
});

test("mixed arguments reach a handler with their bytes restored", async () => {
  const channel = fakeChannel();
  let seen;
  new Rpc(channel, {
    dispatch: (_nid, _method, args) => {
      seen = args;
      return undefined;
    },
  });

  channel.deliver(
    mixedRequest(MIXED_ARGS, 1, NID.MainThreadCommands, "$executeCommand", [
      "ttyx.save",
      new SerializableObjectWithBuffers({
        content: new Uint8Array([4, 5]),
        missing: undefined,
      }),
      new Uint8Array([6]),
      undefined,
    ]),
  );

  await new Promise((resolve) => setTimeout(resolve, 0));

  assert.equal(seen.length, 4);
  assert.equal(seen[0], "ttyx.save");
  assert.ok(seen[1] instanceof SerializableObjectWithBuffers);
  assert.deepEqual([...seen[1].value.content], [4, 5]);
  assert.equal("missing" in seen[1].value, false);
  assert.deepEqual([...seen[2]], [6]);
  assert.equal(seen[3], undefined);
});

test("a reply that carries buffers resolves with its bytes restored", async () => {
  const channel = fakeChannel();
  const rpc = new Rpc(channel);

  const answered = rpc.call(NID.ExtHostCommands, "$executeContributedCommand", [
    "pub.ext.run",
  ]);

  const requestId = readU32(channel.sent[0], 1);
  const json = new TextEncoder().encode(
    JSON.stringify({ text: "hi", bytes: { $$ref$$: 0 }, missing: { $$ref$$: -1 } }),
  );
  const reply = new Uint8Array(5 + 8 + json.length + 4 + 2);
  reply[0] = REPLY_OK_JSON_WITH_BUFFERS;
  new DataView(reply.buffer).setUint32(1, requestId);
  new DataView(reply.buffer).setUint32(5, 1);
  new DataView(reply.buffer).setUint32(9, json.length);
  reply.set(json, 13);
  new DataView(reply.buffer).setUint32(13 + json.length, 2);
  reply.set([7, 8], 17 + json.length);
  channel.deliver(reply);

  const result = await answered;
  assert.ok(result instanceof SerializableObjectWithBuffers);
  assert.equal(result.value.text, "hi");
  assert.deepEqual([...result.value.bytes], [7, 8]);
  assert.equal("missing" in result.value, false);
});
