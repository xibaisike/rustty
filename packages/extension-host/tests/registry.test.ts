import { decodeUtf8, NID } from "@ttyx/vscode-protocol";
import { describe, expect, it, vi } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import {
  createServiceDispatch,
  ServiceRegistry,
  type UnresolvedCall,
} from "../src/services/registry.js";
import {
  ACKNOWLEDGED,
  connectHost,
  REPLY_OK_JSON,
} from "./support/extension-host-peer.js";

describe("service registry", () => {
  it("declares each service's methods and which return values", () => {
    const registry = new ServiceRegistry();

    expect(registry.entry("MainThreadDocuments")).toEqual({
      name: "MainThreadDocuments",
      nid: NID.MainThreadDocuments,
      owner: "browser",
      methods: {
        $tryCreateDocument: "value",
        $tryOpenDocument: "value",
        $trySaveDocument: "value",
      },
    });
    expect(registry.entry("MainThreadStatusBar")?.methods.$setEntry).toBe(
      "void",
    );
    expect(registry.entries().length).toBeGreaterThan(0);
    for (const entry of registry.entries()) {
      expect(NID[entry.name as keyof typeof NID]).toBe(entry.nid);
    }
  });

  it("dispatches a call to an implemented method", () => {
    const registry = new ServiceRegistry();
    const handler = vi.fn(() => "opened");
    registry.implement("MainThreadDocuments", { $tryOpenDocument: handler });
    const onUnresolved = vi.fn();

    const dispatch = createServiceDispatch(registry, onUnresolved);
    const result = dispatch(NID.MainThreadDocuments, "$tryOpenDocument", [
      { uri: "file:///a.txt" },
    ]);

    expect(result).toBe("opened");
    expect(handler).toHaveBeenCalledWith(
      "$tryOpenDocument",
      [{ uri: "file:///a.txt" }],
      undefined,
    );
    expect(onUnresolved).not.toHaveBeenCalled();
  });

  it("answers an implemented method over the host protocol", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    registry.implement("MainThreadDocuments", {
      $tryOpenDocument: () => ({ id: "1" }),
    });
    createHostRpc(
      host,
      createServiceDispatch(registry, () => undefined),
    );

    peer.request(NID.MainThreadDocuments, "$tryOpenDocument", [{}]);

    expect((await peer.nextFrame()).type).toBe(ACKNOWLEDGED);
    const reply = await peer.nextFrame();
    expect(reply.type).toBe(REPLY_OK_JSON);
    expect(JSON.parse(decodeUtf8(reply.body, 4))).toEqual({ id: "1" });
  });

  it("resolves a declared method the host does not implement as unsupported", () => {
    const registry = new ServiceRegistry();

    expect(
      registry.resolve(NID.MainThreadDocuments, "$tryOpenDocument"),
    ).toEqual({
      status: "unsupported",
      service: "MainThreadDocuments",
      method: "$tryOpenDocument",
      kind: "value",
    });
    expect(registry.resolve(NID.MainThreadStatusBar, "$setEntry")).toEqual({
      status: "unsupported",
      service: "MainThreadStatusBar",
      method: "$setEntry",
      kind: "void",
    });
  });

  it("resolves a method absent from the service table as drift", () => {
    const registry = new ServiceRegistry();

    expect(registry.resolve(NID.MainThreadDocuments, "$notAMethod")).toEqual({
      status: "drift",
      service: "MainThreadDocuments",
      nid: NID.MainThreadDocuments,
      method: "$notAMethod",
    });
  });

  it("sends a call for an absent service to the unresolved handler", () => {
    const registry = new ServiceRegistry();
    const onUnresolved = vi.fn((call: UnresolvedCall) => call.status);
    const dispatch = createServiceDispatch(registry, onUnresolved);

    expect(dispatch(NID.MainThreadTheming, "$updateColorTheme", [])).toBe(
      "drift",
    );
    expect(onUnresolved).toHaveBeenLastCalledWith(
      {
        status: "drift",
        service: "MainThreadTheming",
        nid: NID.MainThreadTheming,
        method: "$updateColorTheme",
      },
      [],
      undefined,
    );

    expect(dispatch(9999, "$whatever", [])).toBe("drift");
    expect(onUnresolved).toHaveBeenLastCalledWith(
      { status: "drift", service: null, nid: 9999, method: "$whatever" },
      [],
      undefined,
    );
  });

  it("implements a method the service table does not declare", () => {
    const registry = new ServiceRegistry();
    registry.implement("MainThreadTheming", {
      $updateColorTheme: () => undefined,
    });

    expect(
      registry.resolve(NID.MainThreadTheming, "$updateColorTheme").status,
    ).toBe("implemented");
    expect(registry.entry("MainThreadTheming")).toEqual({
      name: "MainThreadTheming",
      nid: NID.MainThreadTheming,
      owner: "browser",
      methods: {},
    });
  });

  it("refuses to declare a service the runtime does not identify", () => {
    const registry = new ServiceRegistry();
    expect(() => registry.implement("MainThreadNothing", {})).toThrow(
      /not an identifier/,
    );
  });
});
