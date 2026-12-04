import { afterEach, describe, expect, test, vi } from "vitest";
import { SnapshotModel } from "../SnapshotModel";
import type { SnapshotListResponse } from "../../utils/snapshotApi";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const base: SnapshotListResponse = {
  snapshots: [],
  deep: { eligible: true, app: "man" },
  capture: null,
};

describe("SnapshotModel capture state", () => {
  test("polling carries the running → failed transition with its reason", async () => {
    vi.useFakeTimers();
    let phase: "running" | "failed" = "running";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          ...base,
          capture:
            phase === "running"
              ? { captureId: "capture-1", state: "running", pages: 3 }
              : {
                  captureId: "capture-1",
                  state: "failed",
                  reason: "agent run exited without finishing",
                  pages: 3,
                },
        }),
      ),
    );

    const model = new SnapshotModel();
    model.setSession("web-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(model.getSnapshot().data?.capture?.state).toBe("running");
    expect(model.getSnapshot().data?.capture?.pages).toBe(3);

    phase = "failed";
    await vi.advanceTimersByTimeAsync(3000);
    const capture = model.getSnapshot().data?.capture;
    expect(capture?.state).toBe("failed");
    expect(capture?.reason).toBe("agent run exited without finishing");
    model.dispose();
  });

  test("a done capture arrives with its snapshot name", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          ...base,
          snapshots: [{ name: "man-ls", type: "deep", size: 84, createdAt: 2 }],
          capture: { captureId: "capture-1", state: "done", pages: 12, snapshot: "man-ls" },
        }),
      ),
    );

    const model = new SnapshotModel();
    model.setSession("web-1");
    await vi.advanceTimersByTimeAsync(0);
    const data = model.getSnapshot().data;
    expect(data?.capture?.state).toBe("done");
    expect(data?.capture?.snapshot).toBe("man-ls");
    expect(data?.snapshots.map((s) => s.name)).toEqual(["man-ls"]);
    model.dispose();
  });

  test("switching sessions drops the previous session's capture state", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) =>
        jsonResponse(
          String(input).includes("web-1")
            ? {
                ...base,
                capture: { captureId: "capture-1", state: "running", pages: 1 },
              }
            : base,
        ),
      ),
    );

    const model = new SnapshotModel();
    model.setSession("web-1");
    await vi.advanceTimersByTimeAsync(0);
    expect(model.getSnapshot().data?.capture?.state).toBe("running");

    model.setSession("web-2");
    await vi.advanceTimersByTimeAsync(0);
    expect(model.getSnapshot().data?.capture).toBeNull();
    model.dispose();
  });

  test("a failed refresh retains the last capture state, flagged stale", async () => {
    vi.useFakeTimers();
    let fail = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        if (fail) throw new Error("network down");
        return jsonResponse({
          ...base,
          capture: { captureId: "capture-1", state: "running", pages: 2 },
        });
      }),
    );

    const model = new SnapshotModel();
    model.setSession("web-1");
    await vi.advanceTimersByTimeAsync(0);
    fail = true;
    await vi.advanceTimersByTimeAsync(3000);
    const snapshot = model.getSnapshot();
    expect(snapshot.stale).toBe(true);
    expect(snapshot.data?.capture?.state).toBe("running");
    model.dispose();
  });
});