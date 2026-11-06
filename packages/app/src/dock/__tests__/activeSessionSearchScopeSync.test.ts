import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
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
 * the active session becomes the workspace search panel's filename scope.
 */

beforeEach(() => {
  __resetActiveSessionForTests();
  __resetWorkspaceSearchForTests();
  __resetSearchScopeForTests();
  __resetSearchModeForTests();
});

afterEach(cleanup);

describe("active session cwd → workspace search scope", () => {
  test("a fetched cwd for the active session becomes the filename scope", () => {
    const { result } = renderHook(() => useWorkspaceSearchController());
    expect(result.current.filename.scope).toBe("");

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    expect(result.current.filename.scope).toBe("/workspace/src");

    // A later fetch replaces the scope in place.
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/docs");
    });
    expect(result.current.filename.scope).toBe("/workspace/docs");
  });

  test("a server ';' frame cwd lands in the scope the same way", () => {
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

    expect(result.current.filename.scope).toBe("/workspace/src");
  });

  test("inactive-session and non-cwd commits leave the scope alone", () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    expect(result.current.filename.scope).toBe("/workspace/src");

    // Another session's cwd is fetched: remembered, not applied.
    act(() => {
      activeSessionApi.publishCwd("s2", "/workspace/other");
    });
    expect(result.current.filename.scope).toBe("/workspace/src");

    // Switching the active session alone moves nothing — only a fetched
    // cwd for the followed session does.
    act(() => {
      activeSessionApi.activateSession("s2");
    });
    expect(result.current.filename.scope).toBe("/workspace/src");

    // A frame with a null cwd does not clear the scope.
    act(() => {
      activeSessionApi.publishSessionMeta("s1", {
        cwd: null,
        git_branch: null,
        git_commit: null,
        shell: null,
      });
    });
    expect(result.current.filename.scope).toBe("/workspace/src");

    // Once s2's own cwd is fetched, the scope follows it.
    act(() => {
      activeSessionApi.publishCwd("s2", "/workspace/docs");
    });
    expect(result.current.filename.scope).toBe("/workspace/docs");
  });

  test("a republished cwd does not re-arm the search (same value is idempotent)", () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    expect(result.current.filename.scope).toBe("/workspace/src");

    // The panel edits the scope (e.g. "Find in Folder...").
    act(() => {
      result.current.setFilenameScope("/workspace/docs");
    });
    expect(result.current.filename.scope).toBe("/workspace/docs");

    // The same cwd frame repeating does not overwrite the manual scope;
    // only a real change does.
    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    expect(result.current.filename.scope).toBe("/workspace/docs");

    act(() => {
      activeSessionApi.publishCwd("s1", "/workspace/src/deep");
    });
    expect(result.current.filename.scope).toBe("/workspace/src/deep");
  });

  test("deleting a session and reusing its id re-applies its cwd", () => {
    const { result } = renderHook(() => useWorkspaceSearchController());

    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
      activeSessionApi.deleteSession("s1");
      result.current.setFilenameScope("");
    });
    expect(result.current.filename.scope).toBe("");

    // A fresh fetch for a re-keyed session applies again.
    act(() => {
      activeSessionApi.activateSession("s1");
      activeSessionApi.publishCwd("s1", "/workspace/src");
    });
    expect(result.current.filename.scope).toBe("/workspace/src");
  });
});
