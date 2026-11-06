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
} from "../snapshotApi";
import type { SnapshotListResponse } from "../snapshotApi";

afterEach(() => vi.restoreAllMocks());

const listFixture: SnapshotListResponse = {
  snapshots: [
    { name: "20240102-030405", type: "full", size: 12, createdAt: 1704174245 },
    { name: "man-ls", type: "deep", size: 84, createdAt: 1704174300 },
  ],
  deep: { eligible: true, app: "man" },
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
  test("posts with deep and name query parameters", async () => {
    const entry = { name: "mine", type: "deep", size: 40, createdAt: 1 };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(jsonResponse(entry, 201));
    await expect(
      createSnapshot("web-1", { name: "mine", deep: true }),
    ).resolves.toEqual(entry);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/sessions/web-1/snapshots?name=mine&deep=1");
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

  test("deep conflict surfaces as a typed 409", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse({ error: "deep not eligible" }, 409),
    );
    const failure = await createSnapshot("web-1", { deep: true }).catch(
      (err: unknown) => err,
    );
    expect(failure).toBeInstanceOf(SnapshotApiError);
    expect((failure as SnapshotApiError).status).toBe(409);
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
