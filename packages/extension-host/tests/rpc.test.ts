import {
  decodeUtf8,
  NID,
  type RpcCancellation,
  RpcCancelledError,
  SerializableObjectWithBuffers,
} from "@ttyx/vscode-protocol";
import { expect, test } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  ACKNOWLEDGED,
  CANCEL,
  connectHost,
  type Frame,
  REPLY_ERR,
  REPLY_OK_BUFFER,
  REPLY_OK_EMPTY,
  REPLY_OK_JSON,
  REPLY_OK_JSON_WITH_BUFFERS,
  REQUEST_WITH_CANCELLATION,
} from "./support/extension-host-peer.js";

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function readU32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

/** Asks the host for one call and returns the reply frame it answers with. */
async function answer(result: unknown): Promise<Frame> {
  const { host, peer } = connectHost();
  createHostRpc(host, () => result);
  const requestId = peer.request(NID.MainThreadDocuments, "$tryOpenDocument", [
    { path: "/workspace/a.ts" },
  ]);
  const acknowledged = await peer.nextFrame();
  expect(acknowledged).toMatchObject({ type: ACKNOWLEDGED, requestId });
  return peer.nextFrame();
}

test("a call with no result is answered with the empty reply", async () => {
  const reply = await answer(undefined);
  expect(reply.type).toBe(REPLY_OK_EMPTY);
  expect(reply.body.length).toBe(0);
});

test("a byte result is answered with the buffer reply", async () => {
  const reply = await answer(new Uint8Array([1, 2, 3]));
  expect(reply.type).toBe(REPLY_OK_BUFFER);
  expect(readU32(reply.body, 0)).toBe(3);
  expect([...reply.body.subarray(4)]).toEqual([1, 2, 3]);
});

test("a plain result is answered with the JSON reply", async () => {
  const reply = await answer({ ok: true, count: 2 });
  expect(reply.type).toBe(REPLY_OK_JSON);
  expect(JSON.parse(decodeUtf8(reply.body, 4))).toEqual({ ok: true, count: 2 });
});

test("a result with byte values is answered with the JSON-with-buffers reply", async () => {
  const reply = await answer(
    new SerializableObjectWithBuffers({
      text: "hello",
      bytes: new Uint8Array([7, 8]),
      missing: undefined,
    }),
  );
  expect(reply.type).toBe(REPLY_OK_JSON_WITH_BUFFERS);
  const bufferCount = readU32(reply.body, 0);
  const jsonLength = readU32(reply.body, 4);
  expect(bufferCount).toBe(1);
  expect(JSON.parse(decodeUtf8(reply.body, 8, 8 + jsonLength))).toEqual({
    text: "hello",
    bytes: { $$ref$$: 0 },
    missing: { $$ref$$: -1 },
  });
  const buffers = reply.body.subarray(8 + jsonLength);
  expect(readU32(buffers, 0)).toBe(2);
  expect([...buffers.subarray(4)]).toEqual([7, 8]);
});

test("a failed call is answered with the error reply", async () => {
  const { host, peer } = connectHost();
  createHostRpc(host, () => {
    throw new Error("the host refused this call");
  });
  peer.request(NID.MainThreadDocuments, "$tryOpenDocument", []);
  await peer.nextFrame();
  const reply = await peer.nextFrame();
  expect(reply.type).toBe(REPLY_ERR);
  expect(JSON.parse(decodeUtf8(reply.body, 4))).toMatchObject({
    $isError: true,
    name: "Error",
    message: "the host refused this call",
  });
});

test("a call the extension host cancels is released and never answered", async () => {
  const { host, peer } = connectHost();
  let finish!: () => void;
  const running = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let cancellation: RpcCancellation | undefined;
  let cancelled = false;
  createHostRpc(host, (_nid, _method, _args, token) => {
    cancellation = token;
    token?.onCancelled(() => {
      cancelled = true;
    });
    return running.then(() => "a late result");
  });

  const requestId = peer.request(
    NID.MainThreadDocuments,
    "$tryOpenDocument",
    [],
    {
      cancellation: true,
    },
  );
  expect(await peer.nextFrame()).toMatchObject({
    type: ACKNOWLEDGED,
    requestId,
  });
  await flush();
  expect(cancellation).toBeDefined();

  peer.cancel(requestId);
  await flush();
  expect(cancelled).toBe(true);

  finish();
  await flush();
  await expect(peer.nextFrame(50)).rejects.toThrow(/timed out/);
});

test("cancelling a call to the extension host drops its late reply", async () => {
  const { host, peer } = connectHost();
  const rpc = createHostRpc(host, () => undefined);
  const controller = new AbortController();
  const outcomes: string[] = [];
  const call = rpc.call(NID.ExtHostDocuments, "$getDocumentData", [], {
    cancellation: true,
    signal: controller.signal,
  });
  call.then(
    () => outcomes.push("resolved"),
    (error: unknown) =>
      outcomes.push(
        error instanceof RpcCancelledError ? "cancelled" : "failed",
      ),
  );

  const request = await peer.nextFrame();
  expect(request.type).toBe(REQUEST_WITH_CANCELLATION);

  controller.abort();
  expect(await peer.nextFrame()).toMatchObject({
    type: CANCEL,
    requestId: request.requestId,
  });

  peer.replyJson(request.requestId, { content: "a late result" });
  await flush();
  expect(outcomes).toEqual(["cancelled"]);
});
