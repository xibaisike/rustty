import { describe, expect, test } from "vitest";
import type {
  ChangeEntry,
  FileDiff,
  RepositoryContext,
} from "../../../utils/gitApi";
import {
  COMMIT_UNSUPPORTED_REASON,
  stashFileToGitChange,
  toCommitState,
  toGitChanges,
  toRepositoryState,
} from "../gitSurfaceAdapter";

function entry(
  partial: Partial<ChangeEntry> & Pick<ChangeEntry, "path">,
): ChangeEntry {
  return { oldPath: null, states: ["unstaged"], ...partial };
}

describe("toGitChanges", () => {
  test("maps a staged-only entry", () => {
    const [change] = toGitChanges([
      entry({ path: "a.ts", states: ["staged"] }),
    ]);
    expect(change).toEqual({ path: "a.ts", states: ["staged"], oldPath: null });
  });

  test("maps an unstaged-only entry", () => {
    const [change] = toGitChanges([
      entry({ path: "b.ts", states: ["unstaged"] }),
    ]);
    expect(change?.states).toEqual(["unstaged"]);
  });

  test("maps an untracked entry", () => {
    const [change] = toGitChanges([
      entry({ path: "c.ts", states: ["untracked"] }),
    ]);
    expect(change?.states).toEqual(["untracked"]);
  });

  test("staged-then-edited (and conflicted) entries carry both groups", () => {
    const changes = toGitChanges([
      entry({ path: "d.ts", states: ["staged", "unstaged"] }),
    ]);
    expect(changes[0]?.states).toEqual(["staged", "unstaged"]);
  });

  test("keeps the rename's old path", () => {
    const [change] = toGitChanges([
      entry({ path: "new.ts", oldPath: "old.ts", states: ["staged"] }),
    ]);
    expect(change).toMatchObject({ path: "new.ts", oldPath: "old.ts" });
  });

  test("maps an empty list to an empty surface model", () => {
    expect(toGitChanges([])).toEqual([]);
  });
});

function stashFile(
  partial: Pick<FileDiff, "oldPath" | "newPath"> & Partial<FileDiff>,
): FileDiff {
  return {
    availability: "text",
    hunks: [],
    truncated: false,
    oldText: null,
    newText: null,
    ...partial,
  };
}

describe("stashFileToGitChange", () => {
  test("marks an added file, grouped with the stash's committed state", () => {
    expect(
      stashFileToGitChange(stashFile({ oldPath: null, newPath: "a.ts" })),
    ).toEqual({ path: "a.ts", oldPath: null, states: ["staged"], index: "A" });
  });

  test("marks a deleted file and keeps the old path as the row's identity", () => {
    expect(
      stashFileToGitChange(stashFile({ oldPath: "b.ts", newPath: null })),
    ).toEqual({ path: "b.ts", oldPath: null, states: ["staged"], index: "D" });
  });

  test("keeps the rename's old path and letter", () => {
    expect(
      stashFileToGitChange(stashFile({ oldPath: "old.ts", newPath: "new.ts" })),
    ).toEqual({
      path: "new.ts",
      oldPath: "old.ts",
      states: ["staged"],
      index: "R",
    });
  });

  test("marks an in-place modification", () => {
    expect(
      stashFileToGitChange(stashFile({ oldPath: "c.ts", newPath: "c.ts" })),
    ).toEqual({ path: "c.ts", oldPath: null, states: ["staged"], index: "M" });
  });
});

describe("toRepositoryState", () => {
  const ready: RepositoryContext = {
    state: "ready",
    repository: "ttyx",
    head: "main",
  };

  test("ready context carries repository and branch", () => {
    expect(toRepositoryState(ready)).toEqual({
      state: "ready",
      repository: "ttyx",
      branch: "main",
    });
  });

  test("detached/unknown head maps to a null branch", () => {
    const context: RepositoryContext = { ...ready, head: null };
    expect(toRepositoryState(context)).toEqual({
      state: "ready",
      repository: "ttyx",
      branch: null,
    });
  });

  test("outside a repository maps to the surface's noRepository frame", () => {
    expect(toRepositoryState({ state: "notARepository" })).toEqual({
      state: "noRepository",
    });
  });

  test("no context yet is not the surface's problem", () => {
    expect(toRepositoryState(null)).toBeNull();
  });
});

describe("toCommitState", () => {
  test("the read-only service keeps the commit box blocked", () => {
    expect(toCommitState()).toEqual({
      status: "blocked",
      reason: COMMIT_UNSUPPORTED_REASON,
    });
  });
});
