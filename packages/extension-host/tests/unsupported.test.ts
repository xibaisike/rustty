import { decodeUtf8, NID } from "@ttyx/vscode-protocol";
import { describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import {
  createUnsupportedPolicy,
  UnsupportedCallError,
} from "../src/services/unsupported.js";
import {
  ACKNOWLEDGED,
  connectHost,
  REPLY_ERR,
  REPLY_OK_EMPTY,
} from "./support/extension-host-peer.js";

const startHost = () => {
  const { host, peer } = connectHost();
  const calls = new UnimplementedCalls();
  const registry = new ServiceRegistry();
  createHostRpc(
    host,
    createServiceDispatch(registry, createUnsupportedPolicy(calls)),
  );
  return { peer, calls, registry };
};

const replyTo = async (
  peer: ReturnType<typeof startHost>["peer"],
  nid: number,
  method: string,
) => {
  peer.request(nid, method, [{}]);
  expect((await peer.nextFrame()).type).toBe(ACKNOWLEDGED);
  return peer.nextFrame();
};

describe("unsupported-call policy", () => {
  it("rejects an unimplemented value-returning call by service and method", async () => {
    const { peer, calls } = startHost();

    const reply = await replyTo(
      peer,
      NID.MainThreadDocuments,
      "$tryOpenDocument",
    );

    expect(reply.type).toBe(REPLY_ERR);
    const payload = JSON.parse(decodeUtf8(reply.body, 4)) as {
      name: string;
      message: string;
    };
    expect(payload.name).toBe("UnsupportedCallError");
    expect(payload.message).toContain("MainThreadDocuments");
    expect(payload.message).toContain("$tryOpenDocument");
    expect(calls.unsupported()).toEqual([
      {
        service: "MainThreadDocuments",
        method: "$tryOpenDocument",
        kind: "value",
        count: 1,
      },
    ]);
    expect(calls.drift()).toEqual([]);
  });

  it("answers an unimplemented void call with an empty reply and a record", async () => {
    const { peer, calls } = startHost();

    const reply = await replyTo(peer, NID.MainThreadStatusBar, "$setEntry");

    expect(reply.type).toBe(REPLY_OK_EMPTY);
    expect(reply.body.length).toBe(0);
    await expect(peer.nextFrame(50)).rejects.toThrow(/timed out/);
    expect(calls.unsupported()).toEqual([
      {
        service: "MainThreadStatusBar",
        method: "$setEntry",
        kind: "void",
        count: 1,
      },
    ]);
  });

  it("records a method absent from the service table as drift", async () => {
    const { peer, calls } = startHost();

    const reply = await replyTo(peer, NID.MainThreadDocuments, "$notAMethod");

    expect(reply.type).toBe(REPLY_ERR);
    expect(JSON.parse(decodeUtf8(reply.body, 4)).message).toContain(
      "$notAMethod",
    );
    expect(calls.drift()).toEqual([
      {
        service: "MainThreadDocuments",
        method: "$notAMethod",
        kind: null,
        count: 1,
      },
    ]);
    expect(calls.unsupported()).toEqual([]);
  });

  it("records a call on an identifier the host does not declare as drift", async () => {
    const { peer, calls } = startHost();

    // The protocol carries the identifier in one byte, so an identifier the
    // runtime never creates is one above the table's last entry.
    const reply = await replyTo(peer, 200, "$whatever");

    expect(reply.type).toBe(REPLY_ERR);
    expect(JSON.parse(decodeUtf8(reply.body, 4)).message).toContain("nid 200");
    expect(calls.drift()).toEqual([
      { service: "nid 200", method: "$whatever", kind: null, count: 1 },
    ]);
  });

  it("counts repeats and never records an implemented call", () => {
    const registry = new ServiceRegistry();
    registry.implement("MainThreadDocuments", {
      $tryOpenDocument: () => "opened",
    });
    const calls = new UnimplementedCalls();
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );

    expect(dispatch(NID.MainThreadDocuments, "$tryOpenDocument", [])).toBe(
      "opened",
    );
    expect(() =>
      dispatch(NID.MainThreadDocuments, "$trySaveDocument", []),
    ).toThrow(UnsupportedCallError);
    expect(() =>
      dispatch(NID.MainThreadDocuments, "$trySaveDocument", []),
    ).toThrow(UnsupportedCallError);
    expect(dispatch(NID.MainThreadStatusBar, "$setEntry", [])).toBeUndefined();

    expect(calls.unsupported()).toEqual([
      {
        service: "MainThreadDocuments",
        method: "$trySaveDocument",
        kind: "value",
        count: 2,
      },
      {
        service: "MainThreadStatusBar",
        method: "$setEntry",
        kind: "void",
        count: 1,
      },
    ]);
    expect(calls.drift()).toEqual([]);
  });
});
