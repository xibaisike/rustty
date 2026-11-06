// Ported git-change logic (change add-file-git-surfaces tasks 2.4, 2.5).
// `changeStatus` and `changesTree` have no upstream tests, so these are
// characterization cases written against the behavior the surfaces depend on:
// every letter a row can render, conflict detection, and tree grouping.
import { describe, expect, it } from "vitest";

import { DEFAULT_STRINGS } from "../src/i18n";
import {
  describeChange,
  hasStatusColumns,
  hasUncommittedTrackedChanges,
  isConflictedStatusFile,
} from "../src/surfaces/git-view/change-status";
import {
  TREE_INDENT_PX,
  buildChangesTree,
  compactDirectory,
  flattenChangesTree,
} from "../src/surfaces/git-view/changes-tree";
import type { GitChange } from "../src/surfaces/git-view/types";

const change = (path: string, index: string, working_dir: string): GitChange => ({
  path,
  index,
  working_dir,
  states: ["unstaged"],
});

describe("changeStatus letters", () => {
  it("reads the letter off the index column when it carries one", () => {
    expect(describeChange(change("a.ts", "M", " "))).toMatchObject({ code: "M", descriptionKey: "modified" });
    expect(describeChange(change("a.ts", "A", " "))).toMatchObject({ code: "A", descriptionKey: "new" });
    expect(describeChange(change("a.ts", "D", " "))).toMatchObject({ code: "D", descriptionKey: "deleted" });
    expect(describeChange(change("a.ts", "R", " "))).toMatchObject({ code: "R", descriptionKey: "renamed" });
    expect(describeChange(change("a.ts", "C", " "))).toMatchObject({ code: "C", descriptionKey: "copied" });
  });

  it("falls back to the working-tree column", () => {
    expect(describeChange(change("a.ts", " ", "M"))?.code).toBe("M");
    expect(describeChange(change("a.ts", " ", "?"))?.code).toBe("?");
    expect(describeChange(change("a.ts", " ", "?"))?.descriptionKey).toBe("untracked");
  });

  it("marks a conflict whatever column carries it", () => {
    for (const file of [
      change("a.ts", "U", " "),
      change("a.ts", " ", "U"),
      change("a.ts", "A", "A"),
      change("a.ts", "D", "D"),
    ]) {
      expect(isConflictedStatusFile(file)).toBe(true);
      expect(describeChange(file)).toMatchObject({ code: "!", descriptionKey: "conflicted" });
    }
  });

  it("renders no letter at all when no column was reported", () => {
    const blank = { path: "a.ts", index: " ", working_dir: " " };
    expect(hasStatusColumns(blank)).toBe(false);
    expect(describeChange(blank)).toBeNull();
    expect(hasStatusColumns({ path: "a.ts" })).toBe(false);
    expect(hasStatusColumns(change("a.ts", "M", " "))).toBe(true);
  });

  it("names only tracked changes for a rebase", () => {
    expect(hasUncommittedTrackedChanges([change("a.ts", " ", "?")])).toBe(false);
    expect(hasUncommittedTrackedChanges([change("a.ts", " ", "M")])).toBe(true);
    expect(hasUncommittedTrackedChanges([])).toBe(false);
    expect(hasUncommittedTrackedChanges(undefined)).toBe(false);
  });

  it("has a gitView sentence for every letter it can hand back", () => {
    const keys = new Set(
      [
        change("a.ts", "M", " "),
        change("a.ts", "A", " "),
        change("a.ts", "D", " "),
        change("a.ts", "R", " "),
        change("a.ts", "C", " "),
        change("a.ts", " ", "?"),
        change("a.ts", "U", "U"),
      ].map((file) => describeChange(file)!.descriptionKey),
    );
    expect([...keys].sort()).toEqual(
      ["conflicted", "copied", "deleted", "modified", "new", "renamed", "untracked"].sort(),
    );
    for (const key of keys) {
      expect(DEFAULT_STRINGS.gitView.change[key]).toBeTruthy();
      // A tone comes from a token, never a literal colour.
      expect(describeChange(change("a.ts", "M", " "))!.color).toMatch(/^var\(--status-/);
    }
  });
});

describe("changesTree", () => {
  it("keeps the indent the rows render with", () => {
    expect(TREE_INDENT_PX).toBe(14);
  });

  it("collects every file under each ancestor and only at its own directory", () => {
    const root = buildChangesTree([
      change("packages/ui/src/index.ts", "M", " "),
      change("packages/ui/src/app.tsx", "M", " "),
      change("README.md", " ", "?"),
    ]);
    expect(root.files).toHaveLength(3);
    expect(root.directFiles).toHaveLength(1);
    expect(root.children.get("packages")?.files).toHaveLength(2);
    expect(root.children.get("packages")?.directFiles).toHaveLength(0);
  });

  it("compacts a chain that holds nothing but one subdirectory", () => {
    const root = buildChangesTree([change("packages/ui/src/index.ts", "M", " ")]);
    const packages = root.children.get("packages")!;
    const { node, label } = compactDirectory(packages);
    expect(label).toBe("packages/ui/src");
    expect(node.path).toBe("packages/ui/src");
    expect(node.directFiles).toHaveLength(1);
  });

  it("collapses a chain that starts below the listed directory", () => {
    const root = buildChangesTree([change("a/b/c.ts", "M", " ")]);
    const rows = flattenChangesTree(root, new Set());
    expect(rows.map((row) => ("label" in row ? row.label : row.file.path))).toEqual(["a/b"]);
  });

  it("stops compaction where a directory also holds a file", () => {
    const root = buildChangesTree([
      change("packages/ui/src/index.ts", "M", " "),
      change("packages/ui/package.json", "M", " "),
    ]);
    const { node, label } = compactDirectory(root.children.get("packages")!);
    expect(label).toBe("packages/ui");
    expect(node.path).toBe("packages/ui");
  });

  it("walks directories before files, sorted, at one depth per level", () => {
    const root = buildChangesTree([
      change("z.ts", "M", " "),
      change("a/b.ts", "M", " "),
      change("a/c/d.ts", "M", " "),
    ]);
    const collapsed = flattenChangesTree(root, new Set());
    expect(collapsed.map((row) => [row.kind, "label" in row ? row.label : row.file.path, row.depth])).toEqual([
      ["directory", "a", 0],
      ["file", "z.ts", 0],
    ]);

    const expanded = flattenChangesTree(root, new Set(["a"]));
    expect(expanded.map((row) => [row.kind, "label" in row ? row.label : row.file.path, row.depth])).toEqual([
      ["directory", "a", 0],
      // A compacted chain labels from its own name, not from the root.
      ["directory", "c", 1],
      ["file", "a/b.ts", 1],
      ["file", "z.ts", 0],
    ]);
  });

  it("sorts sibling directories by path", () => {
    const root = buildChangesTree([change("b/x.ts", "M", " "), change("a/y.ts", "M", " ")]);
    expect(flattenChangesTree(root, new Set()).map((row) => row.kind)).toEqual(["directory", "directory"]);
    expect(flattenChangesTree(root, new Set()).map((row) => ("label" in row ? row.label : ""))).toEqual(["a", "b"]);
  });

  it("normalizes Windows separators and leading slashes when building, and drops empty paths", () => {
    const root = buildChangesTree([
      change("src/a.ts", "M", " "),
      change("/b.ts", "M", " "),
      change("c\\d\\e.ts", "M", " "),
      change("   ", "M", " "),
    ]);
    // The blank path contributes nothing; the other three land where their
    // normalized form says.
    expect(root.files).toHaveLength(3);
    const rows = flattenChangesTree(root, new Set());
    expect(rows.map((row) => ("label" in row ? row.label : row.file.path))).toEqual([
      "c/d",
      "src",
      "/b.ts",
    ]);
    expect(rows.filter((row) => row.kind === "file").map((row) => ("key" in row ? row.key : ""))).toEqual([
      "file:b.ts",
    ]);
  });
});
