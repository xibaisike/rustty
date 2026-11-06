import { afterEach, describe, expect, test, vi } from "vitest";
import { GitQueryStore, type GitQueryClient } from "../GitQueryStore";
import { GitApiError } from "../../../utils/gitApi";

const emptyChanges = { entries: [], clean: true, truncated: false };
const emptyBranches = { branches: [], truncated: false };
const emptyStashes = { entries: [], truncated: false };
const emptyTags = { tags: [], truncated: false };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function client(context: GitQueryClient["context"]): GitQueryClient {
  return {
    context,
    changes: vi.fn().mockResolvedValue(emptyChanges),
    branches: vi.fn().mockResolvedValue(emptyBranches),
    stashes: vi.fn().mockResolvedValue(emptyStashes),
    tags: vi.fn().mockResolvedValue(emptyTags),
    stashOperation: vi.fn(),
    branchOperation: vi.fn(),
    changesOperation: vi.fn(),
  };
}

afterEach(() => vi.useRealTimers());

describe("GitQueryStore", () => {
  test("discards stale cwd responses and clears previous repository state", async () => {
    const first = deferred<{
      state: "ready";
      repository: string;
      head: null;
    }>();
    const second = deferred<{
      state: "ready";
      repository: string;
      head: null;
    }>();
    const api = client(
      vi
        .fn<GitQueryClient["context"]>()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise),
    );
    const store = new GitQueryStore(api);
    store.setContext({ sessionId: "one", cwd: "/one" });
    store.setContext({ sessionId: "two", cwd: "/two" });
    expect(store.getSnapshot().status).toBe("loading");

    first.resolve({ state: "ready", repository: "one", head: null });
    await Promise.resolve();
    expect(store.getSnapshot().status).toBe("loading");
    second.resolve({ state: "ready", repository: "two", head: null });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));
    expect(store.getSnapshot().data?.context.repository).toBe("two");
  });

  test("distinguishes unavailable, not-a-repository, clean empty, and error states", async () => {
    const context = vi
      .fn<GitQueryClient["context"]>()
      .mockResolvedValueOnce({ state: "notARepository" })
      .mockResolvedValueOnce({ state: "ready", repository: "repo", head: null })
      .mockRejectedValueOnce(new Error("offline"));
    const store = new GitQueryStore(client(context));
    expect(store.getSnapshot().status).toBe("unavailable");
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() =>
      expect(store.getSnapshot().status).toBe("notARepository"),
    );
    store.setContext({ sessionId: "b", cwd: "/b" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));
    expect(store.getSnapshot().data?.changes).toEqual(emptyChanges);
    store.setContext({ sessionId: "c", cwd: "/c" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("error"));
  });

  test("treats workspace permission errors as not-a-repository", async () => {
    // Sessions sitting outside the exposed workspace (e.g. cwd=/tmp) get a
    // permission_denied response; the UI must frame that as "Not a
    // repository" rather than as a hard failure (session-info-panel spec).
    const { GitApiError } = await import("../../../utils/gitApi");
    const context = vi
      .fn<GitQueryClient["context"]>()
      .mockRejectedValue(
        new GitApiError(403, {
          error: "permission_denied",
          message: "The session directory is outside the workspace.",
        }),
      );
    const store = new GitQueryStore(client(context));
    store.setContext({ sessionId: "a", cwd: "/tmp" });
    await vi.waitFor(() =>
      expect(store.getSnapshot().status).toBe("notARepository"),
    );
  });

  test("coalesces invalidations and retains valid data on refresh failure", async () => {
    vi.useFakeTimers();
    const context = vi
      .fn<GitQueryClient["context"]>()
      .mockResolvedValueOnce({
        state: "ready",
        repository: "repo",
        head: "main",
      })
      .mockRejectedValueOnce(new Error("watch refresh failed"));
    const store = new GitQueryStore(client(context), 25);
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(store.getSnapshot().status).toBe("ready");
    store.invalidate();
    store.invalidate();
    store.invalidate();
    await vi.runAllTimersAsync();
    expect(context).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot()).toMatchObject({
      status: "ready",
      refreshing: false,
      refreshError: { message: "watch refresh failed" },
      data: { context: { repository: "repo" } },
    });
  });

  test("loads tags with the rest of the shared data and fails when they do", async () => {
    const context = vi
      .fn<GitQueryClient["context"]>()
      .mockResolvedValue({ state: "ready", repository: "repo", head: "main" });
    const api = client(context);
    api.tags = vi.fn().mockResolvedValue({
      tags: [{ name: "v1.0", commit: "abc", message: "release one" }],
      truncated: false,
    });
    const store = new GitQueryStore(api);
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));
    expect(store.getSnapshot().data?.tags).toEqual({
      tags: [{ name: "v1.0", commit: "abc", message: "release one" }],
      truncated: false,
    });

    // A tag listing failure fails the whole load like a branches failure.
    const failing = client(
      vi
        .fn<GitQueryClient["context"]>()
        .mockResolvedValue({ state: "ready", repository: "repo", head: "main" }),
    );
    failing.tags = vi.fn().mockRejectedValue(new Error("tags offline"));
    const failingStore = new GitQueryStore(failing);
    failingStore.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() =>
      expect(failingStore.getSnapshot().status).toBe("error"),
    );
    expect(failingStore.getSnapshot().error?.message).toBe("tags offline");
  });

  test("refreshes after a branch operation and propagates its failure", async () => {
    const api = client(
      vi.fn<GitQueryClient["context"]>().mockResolvedValue({
        state: "ready",
        repository: "repo",
        head: "main",
      }),
    );
    api.branchOperation = vi.fn().mockRejectedValue(
      new GitApiError(409, {
        error: "process_failed",
        message: "error: refusals surfaces verbatim",
      }),
    );
    const store = new GitQueryStore(api);
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));

    // Failure propagates and does not trigger a refresh.
    await expect(
      store.performBranch("switch", { name: "feature/x" }),
    ).rejects.toMatchObject({ message: expect.stringContaining("refusals") });
    expect(api.context).toHaveBeenCalledTimes(1);

    // Success runs the operation then refreshes the whole snapshot.
    api.branchOperation = vi.fn().mockResolvedValue({
      branches: emptyBranches,
      context: { state: "ready", repository: "repo", head: "feature/x" },
    });
    await store.performBranch("create", {
      name: "feature/x",
      startPoint: "HEAD~1",
    });
    expect(api.branchOperation).toHaveBeenCalledWith(
      { sessionId: "a", cwd: "/a" },
      "create",
      { name: "feature/x", startPoint: "HEAD~1" },
    );
    expect(api.context).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().status).toBe("ready");
  });

  test("passes rename/delete/tag/pull/push arguments through to the api", async () => {
    const api = client(
      vi.fn<GitQueryClient["context"]>().mockResolvedValue({
        state: "ready",
        repository: "repo",
        head: "main",
      }),
    );
    api.branchOperation = vi.fn().mockResolvedValue({
      branches: emptyBranches,
      context: { state: "ready", repository: "repo", head: "main" },
    });
    const store = new GitQueryStore(api);
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));

    await store.performBranch("rename", { name: "old", newName: "new" });
    expect(api.branchOperation).toHaveBeenCalledWith(
      { sessionId: "a", cwd: "/a" },
      "rename",
      { name: "old", startPoint: undefined, newName: "new" },
    );
    await store.performBranch("pull", {});
    expect(api.branchOperation).toHaveBeenCalledWith(
      { sessionId: "a", cwd: "/a" },
      "pull",
      { name: undefined, startPoint: undefined, newName: undefined },
    );
    await store.performBranch("createTag", { name: "main", newName: "v1" });
    expect(api.branchOperation).toHaveBeenCalledWith(
      { sessionId: "a", cwd: "/a" },
      "createTag",
      { name: "main", startPoint: undefined, newName: "v1" },
    );
  });

  test("runs a changes operation and refreshes the snapshot afterwards", async () => {
    const api = client(
      vi.fn<GitQueryClient["context"]>().mockResolvedValue({
        state: "ready",
        repository: "repo",
        head: "main",
      }),
    );
    api.changesOperation = vi.fn().mockResolvedValue({ changes: emptyChanges });
    const store = new GitQueryStore(api);
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));

    await store.performChanges("discardAll");
    expect(api.changesOperation).toHaveBeenCalledWith(
      { sessionId: "a", cwd: "/a" },
      "discardAll",
    );
    expect(api.context).toHaveBeenCalledTimes(2);

    api.changesOperation = vi
      .fn()
      .mockRejectedValue(new GitApiError(500, { error: "x", message: "nope" }));
    await expect(store.performChanges("stageAll")).rejects.toMatchObject({
      message: "nope",
    });
    expect(api.context).toHaveBeenCalledTimes(2); // no refresh on failure
  });

  test("refreshes authoritative state after a completed stash operation", async () => {
    const api = client(
      vi.fn<GitQueryClient["context"]>().mockResolvedValue({
        state: "ready",
        repository: "repo",
        head: "main",
      }),
    );
    api.stashOperation = vi.fn().mockResolvedValue({
      changes: emptyChanges,
      stashes: emptyStashes,
    });
    const store = new GitQueryStore(api);
    store.setContext({ sessionId: "a", cwd: "/a" });
    await vi.waitFor(() => expect(store.getSnapshot().status).toBe("ready"));
    await store.performStash("push");
    expect(api.stashOperation).toHaveBeenCalledTimes(1);
    expect(api.context).toHaveBeenCalledTimes(2);
  });
});
