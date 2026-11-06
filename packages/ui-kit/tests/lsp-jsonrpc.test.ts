// JSON-RPC engine scenarios for task 4.1: numeric request ids, the
// pending-request map, notification dispatch, server-request answers, and
// close/dispose rejection of outstanding work.
import { describe, expect, it } from "vitest";
import { JsonRpcConnection, LspRequestError } from "../src/monaco/lsp/jsonrpc";
import { FakeLspTransport, flushAsync } from "./lsp-fake-transport";

describe("JsonRpcConnection", () => {
  it("assigns numeric request ids and resolves matching results", async () => {
    const transport = new FakeLspTransport();
    const connection = new JsonRpcConnection(transport);

    const first = connection.request("initialize", { processId: null });
    const second = connection.request("shutdown");

    expect(transport.sent).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { processId: null },
      },
      { jsonrpc: "2.0", id: 2, method: "shutdown" },
    ]);

    transport.respond(1, { capabilities: {} });
    transport.respond(2, null);

    await expect(first).resolves.toEqual({ capabilities: {} });
    await expect(second).resolves.toBeNull();
    connection.dispose();
  });

  it("rejects a request with the server's error object", async () => {
    const transport = new FakeLspTransport();
    const connection = new JsonRpcConnection(transport);

    const pending = connection.request("textDocument/hover", {});
    transport.respondError(1, -32601, "method not found");
    const error = await pending.catch((reason: unknown) => reason);

    expect(error).toBeInstanceOf(LspRequestError);
    expect((error as LspRequestError).code).toBe(-32601);
    expect((error as LspRequestError).message).toBe("method not found");
    connection.dispose();
  });

  it("dispatches notifications to subscribers and ignores unknown ones", () => {
    const transport = new FakeLspTransport();
    const connection = new JsonRpcConnection(transport);
    const received: unknown[] = [];
    const subscription = connection.onNotification(
      "textDocument/publishDiagnostics",
      (params) => received.push(params),
    );

    transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: { uri: "file:///a.ts", diagnostics: [] },
    });
    transport.emit({ jsonrpc: "2.0", method: "window/logMessage", params: {} });

    expect(received).toEqual([{ uri: "file:///a.ts", diagnostics: [] }]);
    subscription.dispose();
    transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {},
    });
    expect(received).toHaveLength(1);
    connection.dispose();
  });

  it("answers registered server requests and -32601 for unknowns", async () => {
    const transport = new FakeLspTransport();
    const connection = new JsonRpcConnection(transport);
    connection.onRequest("workspace/configuration", (params) => ({
      items: (params as { items: unknown[] }).items.map(() => null),
    }));

    transport.emit({
      jsonrpc: "2.0",
      id: 7,
      method: "workspace/configuration",
      params: { items: [{}, {}] },
    });
    transport.emit({
      jsonrpc: "2.0",
      id: 8,
      method: "custom/unknown",
      params: {},
    });
    await flushAsync();

    expect(transport.sent).toEqual([
      { jsonrpc: "2.0", id: 7, result: { items: [null, null] } },
      {
        jsonrpc: "2.0",
        id: 8,
        error: { code: -32601, message: "unhandled method custom/unknown" },
      },
    ]);
    connection.dispose();
  });

  it("rejects outstanding requests when the transport closes", async () => {
    const transport = new FakeLspTransport();
    const connection = new JsonRpcConnection(transport);
    const pending = connection.request("initialize", {});
    transport.close();
    await expect(pending).rejects.toThrow(/transport closed/);
    connection.dispose();
  });

  it("rejects outstanding requests on dispose and detaches from the transport", async () => {
    const transport = new FakeLspTransport();
    const connection = new JsonRpcConnection(transport);
    const pending = connection.request("initialize", {});
    connection.dispose();
    await expect(pending).rejects.toThrow(/client disposed/);

    const before = transport.sent.length;
    transport.emit({
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {},
    });
    connection.notify("initialized", {});
    await expect(connection.request("shutdown")).rejects.toThrow(/closed/);
    expect(transport.sent).toHaveLength(before);
  });
});
