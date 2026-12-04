import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  __resetWorkspaceSearchForTests,
  useWorkspaceSearchController,
} from "../../controller/WorkspaceSearchController";
import { __resetSearchModeForTests } from "../../files/searchIntents";
import { __resetSearchScopeForTests } from "../../files/searchScope";
import {
  __resetActiveSessionForTests,
  activeSessionApi,
} from "../controller/ActiveSessionController";

/**
 * The cross-model seam wired in ActiveSessionController: a fetched cwd for
 * the active session is resolved through /api/files/navigation and its
 * workspace-relative path becomes the workspace search panel's filename
 * scope (the scope field rejects absolute paths).
 */

const navigationByCwd = new Map<string, unknown>();
/** cwds whose navigation response is held open until the test resolves it. */
const slowNavigations = new Map<string, Promise<unknown>>();

beforeEach(() => {
  __resetActiveSessionForTests();
  __resetWorkspaceSearchForTests();
  __resetSearchScopeForTests();
  __resetSearchModeForTests();
  navigationByCwd.clear();
  slowNavigations.clear();
  navigationByCwd.set("/workspace", { state: "workspaceRoot", path: "" });
  navigationByCwd.set("/workspace/src", { state: "inWorkspace", path: "src" });
  navigationByCwd.set("/workspace/docs", {
    state: "inWorkspace",
    path: "docs",
  });
  navigationByCwd.set("/workspace/src/deep", {
    state: "inWorkspace",
    path: "src/deep",
  });
  navigationByCwd.set("/outside", { state: "outsideWorkspace" });
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname !== "/api/files/navigation") {
      throw new Error(`Unexpected fetch: ${url.pathname}`);
    }
    const cwd = url.searchParams.get("cwd") ?? "";
    const slow = slowNavigations.get(cwd);
    const body = slow ? await slow : navigationByCwd.get(cwd);
    if (body === undefined) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

/** Let queued navigation promises settle without asserting yet. */
const flush = async (): Promise<void> => {
  await act(async () => {});
};

describe("active session cwd → workspace search scope", () => {
  test("a fetched cwd resolves to a workspace-relative filename scope", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());
    expect(result.current.filename.scope).toBe("");

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));

    // A later fetch replaces the scope in place.
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/docs");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("docs"));
  });

  test("a server ';' frame cwd lands in the scope the same way", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishSessionMeta("s1", {
        cwd: "/workspace/src",
        git_branch: "main",
        git_commit: "abc123",
        shell: "/bin/zsh",
      });
    });

    await waitFor(() => expect(result.current.filename.scope).toBe("src"));
  });

  test("inactive-session and non-cwd commits leave the scope alone", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));

    // Another session's cwd is fetched: remembered, not applied.
    act(() => {
      activeSessionApi.publishCwd("s2", "/workspace/docs");
    });
    await flush();
    expect(result.current.filename.scope).toBe("src");

    // Switching the active session alone moves nothing — only a fetched
    // cwd for the followed session does.
    act(() => {
      activeSessionApi.activateSession("s2");
    });
    await flush();
    expect(result.current.filename.scope).toBe("src");

    // A frame with a null cwd does not clear the scope.
    act(() => {
      activeSessionApi.publishSessionMeta("s1", {
        cwd: null,
        git_branch: null,
        git_commit: null,
        shell: null,
      });
    });
    await flush();
    expect(result.current.filename.scope).toBe("src");

    // Once s2's own cwd is fetched again, the scope follows it.
    act(() => {
      activeSessionApi.publishCwd("s2", "/workspace/src/deep");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src/deep"));
  });

  test("a republished cwd does not re-arm the search (same value is idempotent)", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));

    // The panel edits the scope (e.g. "Find in Folder...").
    act(() => {
      result.current.setFilenameScope("docs");
    });
    expect(result.current.filename.scope).toBe("docs");

    // The same cwd frame repeating does not overwrite the manual scope;
    // only a real change does.
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await flush();
    expect(result.current.filename.scope).toBe("docs");

    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/src/deep");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src/deep"));
  });

  test("deleting a session and reusing its id re-applies its cwd", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));
    act(() => {
      activeSessionApi.deleteSession("s1");
      result.current.setFilenameScope("");
    });
    expect(result.current.filename.scope).toBe("");

    // A fresh fetch for a re-keyed session applies again.
    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));
  });

  test("a cwd outside the workspace falls back to the workspace root", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));

    act(() => {
      activeSessionApi.publishCwd("s1", "/outside");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe(""));
  });

  test("a navigation failure keeps the scope and a later frame retries", async () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("src"));

    // No navigation answer for this cwd yet: the scope stays untouched.
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/late");
    });
    await flush();
    expect(result.current.filename.scope).toBe("src");

    // The next frame of the same cwd retries and applies.
    navigationByCwd.set("/workspace/late", {
      state: "inWorkspace",
      path: "late",
    });
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/late");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("late"));
  });

  test("a stale resolution never overwrites a newer cwd's scope", async () => {
    let resolveSlow: (body: unknown) => void = () => {};
    slowNavigations.set(
      "/workspace/src",
      new Promise((resolve) => {
        resolveSlow = resolve;
      }),
    );
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/docs");
    });
    await waitFor(() => expect(result.current.filename.scope).toBe("docs"));

    // The superseded cwd's navigation finally answers: ignored.
    await act(async () => {
      resolveSlow({ state: "inWorkspace", path: "src" });
    });
    expect(result.current.filename.scope).toBe("docs");
  });
});
