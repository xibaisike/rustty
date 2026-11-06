/**
 * Browser transport binding tests (task 7.1): URL/base-path assembly, auth
 * header carriage (main token flow), JSON error mapping to typed
 * AgentChannelErrors, WebSocket binary normalization, and fetchAuthToken.
 * fetch/WebSocket are injected fakes — no server, no network.
 */
import { describe, expect, it } from "vitest";

import { AgentChannelError } from "../../src/runtime/errors";
import { createBrowserTransport, fetchAuthToken } from "../../src/runtime/transport";
import type { AgentSocket } from "../../src/runtime/types";

interface FakeResponseInit {
  ok?: boolean;
  status?: number;
  statusText?: string;
  body?: string;
}

function fakeResponse(init: FakeResponseInit = {}): Response {
  const { ok = true, status = 200, statusText = "OK", body = "" } = init;
  return {
    ok,
    status,
    statusText,
    text: () => Promise.resolve(body),
  } as unknown as Response;
}

interface RecordedFetch {
  url: string;
  init: RequestInit;
}

function fakeFetch(responses: (Response | Error)[]) {
  const calls: RecordedFetch[] = [];
  const impl = (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url: String(url), init });
    const next = responses.shift();
    if (next === undefined) return Promise.reject(new Error("unexpected fetch"));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next);
  };
  return { impl: impl as unknown as typeof globalThis.fetch, calls };
}

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  url: string;
  binaryType = "blob";
  sent: (string | Uint8Array)[] = [];
  closeCount = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: ((event: { code: number; reason: string; wasClean: boolean }) => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCount += 1;
  }
}

function fakeWebSocketCtor(): typeof globalThis.WebSocket {
  FakeWebSocket.instances = [];
  return FakeWebSocket as unknown as typeof globalThis.WebSocket;
}

describe("createBrowserTransport request()", () => {
  it("builds baseUrl+basePath URLs and carries the Basic auth header", async () => {
    const fetchMock = fakeFetch([fakeResponse({ body: '{"engines":[]}' })]);
    const transport = createBrowserTransport({
      baseUrl: "http://127.0.0.1:7681",
      basePath: "/mounted/",
      getToken: () => "dXNlcjpwYXNz",
      fetchImpl: fetchMock.impl,
    });
    const result = await transport.request<{ engines: unknown[] }>("GET", "/api/agent/engines");
    expect(result).toEqual({ engines: [] });
    const call = fetchMock.calls[0]!;
    expect(call.url).toBe("http://127.0.0.1:7681/mounted/api/agent/engines");
    expect(call.init.method).toBe("GET");
    const headers = call.init.headers as Record<string, string>;
    expect(headers.authorization).toBe("Basic dXNlcjpwYXNz");
    // GET without body carries no content-type.
    expect(headers["content-type"]).toBeUndefined();
    expect(call.init.body).toBeUndefined();
  });

  it("serializes POST bodies as JSON with content-type", async () => {
    const fetchMock = fakeFetch([fakeResponse({ body: '{"id":"run-1"}' })]);
    const transport = createBrowserTransport({ baseUrl: "http://h", fetchImpl: fetchMock.impl });
    await transport.request("POST", "/api/agent/runs", { engine: "e", cwd: "/tmp", prompt: "p" });
    const call = fetchMock.calls[0]!;
    expect((call.init.headers as Record<string, string>)["content-type"]).toBe("application/json");
    expect(call.init.body).toBe(JSON.stringify({ engine: "e", cwd: "/tmp", prompt: "p" }));
  });

  it("supports async token providers and omits the header without one", async () => {
    const withToken = fakeFetch([fakeResponse({ body: "{}" })]);
    const transportA = createBrowserTransport({
      baseUrl: "http://h",
      getToken: async () => "tok",
      fetchImpl: withToken.impl,
    });
    await transportA.request("GET", "/api/agent/runs");
    expect((withToken.calls[0]!.init.headers as Record<string, string>).authorization).toBe(
      "Basic tok",
    );

    const without = fakeFetch([fakeResponse({ body: "{}" })]);
    const transportB = createBrowserTransport({ baseUrl: "http://h", fetchImpl: without.impl });
    await transportB.request("GET", "/api/agent/runs");
    expect(
      (without.calls[0]!.init.headers as Record<string, string>).authorization,
    ).toBeUndefined();
  });

  it("maps non-2xx server bodies to typed errors (code/message/status)", async () => {
    const fetchMock = fakeFetch([
      fakeResponse({
        ok: false,
        status: 400,
        body: '{"error":"unknown_engine","message":"engine `ghost` is not in the registry"}',
      }),
    ]);
    const transport = createBrowserTransport({ baseUrl: "http://h", fetchImpl: fetchMock.impl });
    const error = await transport
      .request("POST", "/api/agent/runs", {})
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(AgentChannelError);
    expect((error as AgentChannelError).code).toBe("unknown_engine");
    expect((error as AgentChannelError).status).toBe(400);
    expect((error as AgentChannelError).message).toContain("not in the registry");
  });

  it("falls back to http_<status> without a server error body, and transport on fetch failure", async () => {
    const noBody = fakeFetch([fakeResponse({ ok: false, status: 502, statusText: "Bad Gateway" })]);
    const transportA = createBrowserTransport({ baseUrl: "http://h", fetchImpl: noBody.impl });
    const errorA = await transportA.request("GET", "/x").catch((caught: unknown) => caught);
    expect((errorA as AgentChannelError).code).toBe("http_502");
    expect((errorA as AgentChannelError).status).toBe(502);

    const boom = fakeFetch([new Error("network down")]);
    const transportB = createBrowserTransport({ baseUrl: "http://h", fetchImpl: boom.impl });
    const errorB = await transportB.request("GET", "/x").catch((caught: unknown) => caught);
    expect((errorB as AgentChannelError).code).toBe("transport");
  });
});

describe("createBrowserTransport connect()", () => {
  it("converts http(s) URLs to ws(s), forces arraybuffer, and normalizes frames", () => {
    const transport = createBrowserTransport({
      baseUrl: "https://example.com",
      basePath: "/mounted",
      WebSocketImpl: fakeWebSocketCtor(),
    });
    const socket: AgentSocket = transport.connect("/ws/agent") as AgentSocket;
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toBe("wss://example.com/mounted/ws/agent");
    expect(ws.binaryType).toBe("arraybuffer");

    const messages: (Uint8Array | string)[] = [];
    let opened = 0;
    socket.onOpen = () => {
      opened += 1;
    };
    socket.onMessage = (data) => messages.push(data);
    ws.onopen?.();
    expect(opened).toBe(1);

    // Binary frames arrive as Uint8Array views over the ArrayBuffer.
    const buffer = new Uint8Array([0x4f, 0x68, 0x69]).buffer; // 'O' + "hi"
    ws.onmessage?.({ data: buffer });
    const delivered = messages[0];
    expect(delivered).toBeInstanceOf(Uint8Array);
    expect(Array.from(delivered as Uint8Array)).toEqual([0x4f, 0x68, 0x69]);

    // Text frames pass through (server never sends them; robustness).
    ws.onmessage?.({ data: "plain" });
    expect(messages[1]).toBe("plain");

    socket.send('{"runId":"r"}');
    socket.send(new Uint8Array([1, 2]));
    expect(ws.sent).toHaveLength(2);

    socket.close();
    expect(ws.closeCount).toBe(1);
  });

  it("maps close and error events onto the AgentSocket callbacks", () => {
    const transport = createBrowserTransport({
      baseUrl: "http://example.com",
      WebSocketImpl: fakeWebSocketCtor(),
    });
    const socket = transport.connect("/ws/agent") as AgentSocket;
    const ws = FakeWebSocket.instances[0]!;
    expect(ws.url).toBe("ws://example.com/ws/agent");

    const closes: { code: number; reason: string; wasClean: boolean }[] = [];
    const errors: unknown[] = [];
    socket.onClose = (info) => closes.push(info);
    socket.onError = (error) => errors.push(error);

    ws.onclose?.({ code: 1006, reason: "", wasClean: false });
    expect(closes).toEqual([{ code: 1006, reason: "", wasClean: false }]);
    ws.onerror?.();
    expect(errors).toHaveLength(1);
    expect((errors[0] as AgentChannelError).code).toBe("transport");
  });

  it("resolves relative paths against the page location (same-origin default)", () => {
    const transport = createBrowserTransport({
      basePath: "/mounted",
      WebSocketImpl: fakeWebSocketCtor(),
    });
    transport.connect("/ws/agent");
    const ws = FakeWebSocket.instances[0]!;
    // jsdom's location is http://localhost:3000 by default.
    expect(ws.url.startsWith("ws://")).toBe(true);
    expect(ws.url).toContain("/mounted/ws/agent");
    expect(ws.url).not.toContain("http://");
  });
});

describe("fetchAuthToken", () => {
  it("reads the token exactly like the main app flow (GET {base}/token)", async () => {
    const fetchMock = fakeFetch([fakeResponse({ body: '{"token": "dXNlcjpwYXNz"}' })]);
    const token = await fetchAuthToken({
      baseUrl: "http://127.0.0.1:7681",
      basePath: "/mounted",
      fetchImpl: fetchMock.impl,
    });
    expect(token).toBe("dXNlcjpwYXNz");
    expect(fetchMock.calls[0]!.url).toBe("http://127.0.0.1:7681/mounted/token");
  });

  it("rejects typed errors on failure or malformed payloads", async () => {
    const notOk = fakeFetch([fakeResponse({ ok: false, status: 401, statusText: "Unauthorized" })]);
    const errorA = await fetchAuthToken({ baseUrl: "http://h", fetchImpl: notOk.impl }).catch(
      (caught: unknown) => caught,
    );
    expect((errorA as AgentChannelError).code).toBe("http_401");

    const malformed = fakeFetch([fakeResponse({ body: '{"nope": 1}' })]);
    const errorB = await fetchAuthToken({ baseUrl: "http://h", fetchImpl: malformed.impl }).catch(
      (caught: unknown) => caught,
    );
    expect((errorB as AgentChannelError).code).toBe("transport");
  });
});
