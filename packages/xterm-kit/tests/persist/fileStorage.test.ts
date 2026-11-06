/**
 * FileStorage tests (task 8.1): InMemoryFileStorage semantics and the
 * HttpFileStorage binding against a MOCK fetch — exact URLs, auth header,
 * If-Match/If-None-Match carriage, verbatim raw bodies, and the server's
 * error-code mapping (no server, no network).
 */
import { describe, expect, it } from "vitest";

import {
  createHttpFileStorage,
  FileStorageError,
  InMemoryFileStorage,
} from "../../src/persist/fileStorage";

function fakeResponse(init: {
  ok?: boolean;
  status?: number;
  statusText?: string;
  body?: string;
}): Response {
  const { ok = true, status = 200, statusText = "OK", body = "" } = init;
  return { ok, status, statusText, text: () => Promise.resolve(body) } as unknown as Response;
}

interface RecordedCall {
  url: string;
  init: RequestInit & { headers: Headers };
}

function fakeFetch(responses: (Response | Error)[]) {
  const calls: RecordedCall[] = [];
  const impl = (url: string | URL | Request, init: RequestInit = {}): Promise<Response> => {
    calls.push({ url: String(url), init: { ...init, headers: new Headers(init.headers) } });
    const next = responses.shift();
    if (next === undefined) return Promise.reject(new Error("unexpected fetch"));
    if (next instanceof Error) return Promise.reject(next);
    return Promise.resolve(next);
  };
  return { impl: impl as unknown as typeof globalThis.fetch, calls };
}

const textFileBody = JSON.stringify({
  path: "notes/book.md",
  content: "---\nbody\n",
  encoding: "utf-8",
  size: 11,
  mtime: "2026-10-23T12:00:00Z",
  etag: "etag-v1",
});

const metadataBody = JSON.stringify({
  path: "notes/book.md",
  size: 11,
  mtime: "2026-10-23T12:00:01Z",
  etag: "etag-v2",
});

describe("InMemoryFileStorage", () => {
  it("reads null for missing files and round-trips content with versions", async () => {
    const storage = new InMemoryFileStorage();
    expect(await storage.readText("notes/book.md")).toBeNull();

    const v1 = await storage.writeText("notes/book.md", "first");
    expect(v1).toBe("1");
    expect(await storage.readText("notes/book.md")).toEqual({ content: "first", version: "1" });

    const v2 = await storage.writeText("notes/book.md", "second", v1);
    expect(v2).toBe("2");
    expect((await storage.readText("notes/book.md"))!.content).toBe("second");
  });

  it("enforces optimistic concurrency, create-only, and unconditional writes", async () => {
    const storage = new InMemoryFileStorage();
    await expect(storage.writeText("a.md", "x", "1")).rejects.toMatchObject({ code: "not_found" });

    await storage.writeText("a.md", "x", "*");
    await expect(storage.writeText("a.md", "y", "*")).rejects.toMatchObject({ code: "conflict" });
    await expect(storage.writeText("a.md", "y", "stale")).rejects.toMatchObject({
      code: "file_changed",
    });

    // Unconditional overwrite ignores versions.
    const v3 = await storage.writeText("a.md", "z");
    expect(v3).toBe("2");
    expect(storage.has("a.md")).toBe(true);
  });
});

describe("createHttpFileStorage readText", () => {
  it("GETs the text endpoint with path query and auth header", async () => {
    const fetchMock = fakeFetch([fakeResponse({ body: textFileBody })]);
    const storage = createHttpFileStorage({
      baseUrl: "http://127.0.0.1:7681",
      basePath: "/mounted/",
      getToken: () => "dXNlcjpwYXNz",
      fetchImpl: fetchMock.impl,
    });
    const result = await storage.readText("notes/book.md");
    expect(result).toEqual({ content: "---\nbody\n", version: "etag-v1" });

    const call = fetchMock.calls[0]!;
    expect(call.url).toBe(
      "http://127.0.0.1:7681/mounted/api/files/text?path=notes%2Fbook.md",
    );
    expect(call.init.method).toBe("GET");
    expect(call.init.headers.get("authorization")).toBe("Basic dXNlcjpwYXNz");
  });

  it("maps 404 to null and other failures to typed errors", async () => {
    const notFound = fakeFetch([
      fakeResponse({
        ok: false,
        status: 404,
        body: JSON.stringify({ error: "not_found", message: "gone", path: "notes/x.md" }),
      }),
    ]);
    const storageA = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: notFound.impl });
    expect(await storageA.readText("notes/x.md")).toBeNull();

    const denied = fakeFetch([
      fakeResponse({
        ok: false,
        status: 403,
        body: JSON.stringify({ error: "permission_denied", message: "nope", path: "notes/x.md" }),
      }),
    ]);
    const storageB = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: denied.impl });
    const error = await storageB.readText("notes/x.md").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FileStorageError);
    expect((error as FileStorageError).code).toBe("permission_denied");
    expect((error as FileStorageError).status).toBe(403);
    expect((error as FileStorageError).path).toBe("notes/x.md");

    const broken = fakeFetch([fakeResponse({ body: "not json" })]);
    const storageC = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: broken.impl });
    await expect(storageC.readText("notes/x.md")).rejects.toMatchObject({ code: "bad_response" });
  });
});

describe("createHttpFileStorage writeText", () => {
  it("PUTs raw content with If-Match when a version is expected", async () => {
    const fetchMock = fakeFetch([fakeResponse({ body: metadataBody })]);
    const storage = createHttpFileStorage({
      baseUrl: "http://h",
      getToken: async () => "tok",
      fetchImpl: fetchMock.impl,
    });
    const content = "# book\n\nverbatim: é✓\r\nlines\n";
    const version = await storage.writeText("notes/book.md", content, "etag-v1");
    expect(version).toBe("etag-v2");

    const call = fetchMock.calls[0]!;
    expect(call.url).toBe("http://h/api/files/text?path=notes%2Fbook.md");
    expect(call.init.method).toBe("PUT");
    expect(call.init.headers.get("if-match")).toBe("etag-v1");
    expect(call.init.headers.get("authorization")).toBe("Basic tok");
    // The body is the RAW content string — never JSON-wrapped.
    expect(call.init.body).toBe(content);
  });

  it("POSTs the upload endpoint (with mkdir=1) for unconditional and create-only writes", async () => {
    const fetchMock = fakeFetch([
      fakeResponse({ body: metadataBody }),
      fakeResponse({ body: metadataBody }),
    ]);
    const storage = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: fetchMock.impl });

    await storage.writeText("notes/book.md", "unconditional");
    const plain = fetchMock.calls[0]!;
    // mkdir=1: first saves create missing parent dirs inside the workspace
    // root (file-service opt-in param) — notes/ and runs/ need no bootstrap.
    expect(plain.url).toBe("http://h/api/files/upload?path=notes%2Fbook.md&mkdir=1");
    expect(plain.init.method).toBe("POST");
    expect(plain.init.headers.get("if-match")).toBeNull();
    expect(plain.init.headers.get("if-none-match")).toBeNull();
    expect(plain.init.body).toBe("unconditional");

    await storage.writeText("notes/book.md", "create-only", "*");
    const createOnly = fetchMock.calls[1]!;
    expect(createOnly.url).toBe("http://h/api/files/upload?path=notes%2Fbook.md&mkdir=1");
    expect(createOnly.init.method).toBe("POST");
    expect(createOnly.init.headers.get("if-none-match")).toBe("*");
  });

  it("maps 409 file_changed and transport failures to typed errors", async () => {
    const changed = fakeFetch([
      fakeResponse({
        ok: false,
        status: 409,
        body: JSON.stringify({ error: "file_changed", message: "moved on", path: "a.md" }),
      }),
    ]);
    const storageA = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: changed.impl });
    const error = await storageA
      .writeText("a.md", "x", "stale")
      .catch((caught: unknown) => caught);
    expect((error as FileStorageError).code).toBe("file_changed");
    expect((error as FileStorageError).status).toBe(409);

    const offline = fakeFetch([new Error("network down")]);
    const storageB = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: offline.impl });
    const transportError = await storageB
      .writeText("a.md", "x")
      .catch((caught: unknown) => caught);
    expect((transportError as FileStorageError).code).toBe("transport");
  });
});

describe("InMemoryFileStorage deleteFile + readRange (add-notebook-run-history 5.1/4.1)", () => {
  it("deleteFile removes the file and throws not_found for missing paths", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText("nb/runs/run-1.ndjson", "bytes");
    await storage.deleteFile("nb/runs/run-1.ndjson");
    expect(await storage.readText("nb/runs/run-1.ndjson")).toBeNull();
    const error = await storage.deleteFile("nb/runs/run-1.ndjson").catch((caught: unknown) => caught);
    expect((error as FileStorageError).code).toBe("not_found");
  });

  it("readRange slices bytes with EOF semantics", async () => {
    const storage = new InMemoryFileStorage();
    await storage.writeText("f.bin", "abcdefghij");
    expect(new TextDecoder().decode(await storage.readRange("f.bin", 0, 4))).toBe("abcd");
    expect(new TextDecoder().decode(await storage.readRange("f.bin", 8, 4))).toBe("ij"); // short page = EOF
    expect((await storage.readRange("f.bin", 10, 4)).length).toBe(0); // at EOF
    const error = await storage.readRange("missing.bin", 0, 4).catch((caught: unknown) => caught);
    expect((error as FileStorageError).code).toBe("not_found");
  });
});

describe("createHttpFileStorage deleteFile + readRange (add-notebook-run-history 5.1/4.1)", () => {
  function binaryResponse(init: { status?: number; body?: Uint8Array }): Response {
    const { status = 206, body = new Uint8Array(0) } = init;
    return {
      ok: status >= 200 && status < 300,
      status,
      statusText: "",
      text: () => Promise.resolve(new TextDecoder().decode(body)),
      arrayBuffer: () => Promise.resolve(body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength)),
    } as unknown as Response;
  }

  it("deleteFile issues DELETE on the text route with the auth header", async () => {
    const fetchMock = fakeFetch([fakeResponse({ body: JSON.stringify({ path: "nb/runs/run-1.ndjson" }) })]);
    const storage = createHttpFileStorage({
      baseUrl: "http://h",
      getToken: () => "tok",
      fetchImpl: fetchMock.impl,
    });
    await storage.deleteFile("nb/runs/run-1.ndjson");
    const call = fetchMock.calls[0]!;
    expect(call.url).toBe("http://h/api/files/text?path=nb%2Fruns%2Frun-1.ndjson");
    expect(call.init.method).toBe("DELETE");
    expect(call.init.headers.get("authorization")).toBe("Basic tok");
  });

  it("deleteFile maps the structured 404 body to not_found", async () => {
    const fetchMock = fakeFetch([
      fakeResponse({
        ok: false,
        status: 404,
        body: JSON.stringify({ error: "not_found", message: "gone", path: "nb/runs/run-9.ndjson" }),
      }),
    ]);
    const storage = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: fetchMock.impl });
    const error = await storage.deleteFile("nb/runs/run-9.ndjson").catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(FileStorageError);
    expect((error as FileStorageError).code).toBe("not_found");
  });

  it("readRange carries the Range header and returns the page bytes", async () => {
    const page = new TextEncoder().encode("PAGE-BYTES");
    const fetchMock = fakeFetch([binaryResponse({ body: page })]);
    const storage = createHttpFileStorage({
      baseUrl: "http://h",
      getToken: () => "tok",
      fetchImpl: fetchMock.impl,
    });
    const bytes = await storage.readRange("nb/runs/run-1.ndjson", 1024, 10);
    const call = fetchMock.calls[0]!;
    expect(call.url).toBe("http://h/api/files/download?path=nb%2Fruns%2Frun-1.ndjson");
    expect(call.init.headers.get("range")).toBe("bytes=1024-1033");
    expect(call.init.headers.get("authorization")).toBe("Basic tok");
    expect(new TextDecoder().decode(bytes)).toBe("PAGE-BYTES");
  });

  it("readRange treats 416 as EOF and slices a range-ignoring 200", async () => {
    const eof = fakeFetch([binaryResponse({ status: 416 })]);
    const storageA = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: eof.impl });
    expect((await storageA.readRange("f", 5000, 100)).length).toBe(0);

    const full = new TextEncoder().encode("0123456789");
    const ignorant = fakeFetch([binaryResponse({ status: 200, body: full })]);
    const storageB = createHttpFileStorage({ baseUrl: "http://h", fetchImpl: ignorant.impl });
    expect(new TextDecoder().decode(await storageB.readRange("f", 2, 4))).toBe("2345");
  });
});
