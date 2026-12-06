import { afterEach, describe, expect, test, vi } from "vitest";
import {
  SnapshotApiError,
  createSnapshot,
  deleteSnapshot,
  fetchSnapshots,
  parseSnapshotListResponse,
  renameSnapshot,
  snapshotDownloadUrl,
  snapshotOpenUrl,
  startDeepCapture,
} from "../snapshotApi";
import type { SnapshotListResponse } from "../snapshotApi";

afterEach(() => vi.restoreAllMocks());

const listFixture: SnapshotListResponse = {
  snapshots: [
    { name: "20240102-030405", type: "full", size: 12, createdAt: 1704174245 },
    { name: "man-ls", type: "deep", size: 84, createdAt: 1704174300 },
  ],
  deep: { eligible: true, app: "man" },
  capture: null,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("parseSnapshotListResponse", () => {
  test("accepts a well-formed response", () => {
    expect(parseSnapshotListResponse(listFixture)).toEqual(listFixture);
  });

  test("rejects malformed shapes instead of trusting the wire", () => {
    for (const bad of [
      null,
      [],
      {},
      { snapshots: [], deep: { eligible: "yes", app: null } },
      { snapshots: [{ name: 1, type: "full", size: 1, createdAt: 1 }], deep: { eligible: true, app: null } },
      { snapshots: [{ name: "a", type: "scroll", size: 1, createdAt: 1 }], deep: { eligible: true, app: null } },
      { snapshots: [{ name: "a", size: 1, createdAt: 1 }], deep: { eligible: true, app: null } },
      { snapshots: null, deep: { eligible: true, app: null } },
    ]) {
      expect(() => parseSnapshotListResponse(bad)).toThrow(/malformed/);
    }
  });
});

describe("fetchSnapshots", () => {
  test("fetches the session's list with the abort signal", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(listFixture));
    const controller = new AbortController();
    await expect(fetchSnapshots("web-1", { signal: controller.signal })).resolves.toEqual(
      listFixture,
    );
    expect(fetchMock).toHaveBeenCalledWith("/api/sessions/web-1/snapshots", {
      signal: controller.signal,
    });
  });

  test("escapes the session name in the path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse({ snapshots: [], deep: { eligible: false, app: null } }));
    await fetchSnapshots("a/b c");
    expect(fetchMock).toHaveBeenCalledWith("/api/sessions/a%2Fb%20c/snapshots", undefined);
  });

  test("surfaces a typed error with the server message", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "session not found" }, 404),
    );
    const failure = await fetchSnapshots("ghost").catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(SnapshotApiError);
    expect((failure as SnapshotApiError).status).toBe(404);
    expect((failure as SnapshotApiError).message).toContain("session not found");
  });
});

describe("createSnapshot", () => {
  test("posts a full-create with an optional name", async () => {
    const entry = { name: "mine", type: "full", size: 40, createdAt: 1 };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(entry, 201));
    await expect(createSnapshot("web-1", { name: "mine" })).resolves.toEqual(entry);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/web-1/snapshots?name=mine");
    expect(init).toMatchObject({ method: "POST" });
  });

  test("posts a bare full-create without query parameters", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse({ name: "20240102-030405", type: "full", size: 3, createdAt: 1 }, 201),
      );
    await createSnapshot("web-1");
    expect(fetchMock.mock.calls[0][0]).toBe("/api/sessions/web-1/snapshots");
  });
});

describe("startDeepCapture", () => {
  test("posts deep=1 and resolves the 202 job handle", async () => {
    const handle = { captureId: "capture-1", runId: "run-9", state: "running" };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(handle, 202));
    await expect(startDeepCapture("web-1")).resolves.toEqual(handle);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/web-1/snapshots?deep=1");
    expect(init).toMatchObject({ method: "POST" });
  });

  test("carries an optional snapshot name", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        jsonResponse({ captureId: "c", runId: "r", state: "running" }, 202),
      );
    await startDeepCapture("web-1", { name: "man-ls" });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/sessions/web-1/snapshots?deep=1&name=man-ls",
    );
  });

  test("deep conflict surfaces as a typed 409", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "deep not eligible" }, 409),
    );
    const failure = await startDeepCapture("web-1").catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(SnapshotApiError);
    expect((failure as SnapshotApiError).status).toBe(409);
    expect((failure as SnapshotApiError).message).toContain("deep not eligible");
  });

  test("a held capture lock surfaces as a typed 503", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "capture in progress" }, 503),
    );
    const failure = await startDeepCapture("web-1").catch((err: unknown) => err);
    expect(failure).toBeInstanceOf(SnapshotApiError);
    expect((failure as SnapshotApiError).status).toBe(503);
  });

  test("rejects a malformed handle instead of trusting the wire", () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ captureId: "c", runId: "r", state: "done" }, 202),
    );
    return expect(startDeepCapture("web-1")).rejects.toThrow(/malformed/);
  });
});

describe("capture state in the list response", () => {
  test("absent or null capture parses as null", () => {
    const { capture: _omit, ...without } = listFixture;
    expect(parseSnapshotListResponse(without).capture).toBeNull();
    expect(parseSnapshotListResponse(listFixture).capture).toBeNull();
  });

  test("running, done and failed states parse with their fields", () => {
    const running = {
      captureId: "capture-1",
      state: "running",
      pages: 3,
    };
    expect(parseSnapshotListResponse({ ...listFixture, capture: running }).capture).toEqual({
      captureId: "capture-1",
      state: "running",
      reason: null,
      pages: 3,
      snapshot: null,
    });

    const done = {
      captureId: "capture-1",
      state: "done",
      pages: 12,
      snapshot: "man-ls",
    };
    expect(parseSnapshotListResponse({ ...listFixture, capture: done }).capture).toEqual({
      captureId: "capture-1",
      state: "done",
      reason: null,
      pages: 12,
      snapshot: "man-ls",
    });

    const failed = {
      captureId: "capture-1",
      state: "failed",
      reason: "agent run exited without finishing",
      pages: 2,
    };
    expect(parseSnapshotListResponse({ ...listFixture, capture: failed }).capture).toEqual({
      captureId: "capture-1",
      state: "failed",
      reason: "agent run exited without finishing",
      pages: 2,
      snapshot: null,
    });
  });

  test("malformed capture shapes are rejected", () => {
    for (const bad of [
      { state: "running", pages: 0 },
      { captureId: "c", state: "paused", pages: 0 },
      { captureId: "c", state: "running", pages: "many" },
      { captureId: "c", state: "failed", pages: 0, reason: 7 },
      "running",
    ]) {
      expect(() => parseSnapshotListResponse({ ...listFixture, capture: bad })).toThrow(
        /malformed/,
      );
    }
  });
});

describe("renameSnapshot", () => {
  test("sends a PATCH with the new name", async () => {
    const entry = { name: "after", type: "full", size: 4, createdAt: 2 };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(entry, 200));
    await expect(renameSnapshot("web-1", "before", "after")).resolves.toEqual(entry);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/web-1/snapshots/before");
    expect(init).toMatchObject({
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "after" }),
    });
  });
});

describe("deleteSnapshot", () => {
  test("sends a DELETE and tolerates an empty 204 body", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));
    await expect(deleteSnapshot("web-1", "old")).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "DELETE" });
  });

  test("unknown snapshot raises a typed 404", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "snapshot not found" }, 404),
    );
    await expect(deleteSnapshot("web-1", "ghost")).rejects.toMatchObject({
      status: 404,
    });
  });
});

describe("open and download URLs", () => {
  test("open is inline and download adds the attachment flag", () => {
    expect(snapshotOpenUrl("web-1", "man-ls")).toBe(
      "/api/sessions/web-1/snapshots/man-ls",
    );
    expect(snapshotDownloadUrl("web-1", "man-ls")).toBe(
      "/api/sessions/web-1/snapshots/man-ls?download=1",
    );
  });
});
