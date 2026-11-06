// Ported file-tree logic (change add-file-git-surfaces tasks 2.1, 2.2, 2.3, 2.6).
// `fileTreeStatus`, `directoryRequests` and the path disambiguation run their
// upstream cases against the kit copy — the parity guarantee behind the port.
// Row geometry has no upstream tests, so those cases are kit-written from the
// constants the surface renders with.
import { describe, expect, it } from "vitest";

import {
  FILE_TREE_BASE_PADDING_PX,
  FILE_TREE_INDENT_PX,
  fileTreeRowPaddingLeft,
  fileTreeRowStateClassName,
} from "../src/surfaces/file-view/file-tree-row";
import {
  areDirectoryNodesEqual,
  buildFileTreeStatusIndex,
} from "../src/surfaces/file-view/file-tree-status";
import { DirectoryRequests } from "../src/surfaces/file-view/directory-requests";
import { getDisambiguatingFolders, normalizeFilePath } from "../src/lib/path-utils";

describe("fileTreeRow geometry", () => {
  it("indents one step per depth from the base padding, depths 0 through 5", () => {
    for (let depth = 0; depth <= 5; depth += 1) {
      expect(fileTreeRowPaddingLeft(depth)).toBe(
        `${FILE_TREE_BASE_PADDING_PX + depth * FILE_TREE_INDENT_PX}px`,
      );
    }
    expect(fileTreeRowPaddingLeft(0)).toBe("8px");
    expect(fileTreeRowPaddingLeft(5)).toBe("68px");
  });

  it("lets a tree under a deeper header keep its own base padding", () => {
    expect(fileTreeRowPaddingLeft(2, 16)).toBe("40px");
  });

  it("carries the selection tint for an active row and the hover tint at rest", () => {
    expect(fileTreeRowStateClassName(true)).toContain("bg-interactive-selection");
    expect(fileTreeRowStateClassName(true)).toContain("text-interactive-selection-foreground");
    expect(fileTreeRowStateClassName(false)).toContain("hover:bg-interactive-hover");
    expect(fileTreeRowStateClassName(false)).not.toContain("bg-interactive-selection");
  });
});

describe("fileTreeStatus (upstream cases)", () => {
  it("preserves no-op snapshots and includes every rendered field and ordering", () => {
    const nodes: Parameters<typeof areDirectoryNodesEqual>[0] = [
      { name: "a.ts", path: "/a.ts", type: "file", extension: "ts", relativePath: "a.ts" },
      { name: "b", path: "/b", type: "directory" },
    ];
    expect(areDirectoryNodesEqual(nodes, nodes.map((node) => ({ ...node })))).toBe(true);
    expect(areDirectoryNodesEqual(nodes, [...nodes].reverse())).toBe(false);
    expect(areDirectoryNodesEqual(nodes, nodes.slice(0, 1))).toBe(false);
    for (const change of [
      { name: "other" },
      { path: "/other" },
      { extension: "js" },
      { relativePath: "other" },
    ]) {
      expect(areDirectoryNodesEqual(nodes, [{ ...nodes[0], ...change }, nodes[1]])).toBe(false);
    }
    expect(areDirectoryNodesEqual(nodes, [{ ...nodes[0], type: "directory" }, nodes[1]])).toBe(false);
  });

  it("keeps status precedence, duplicate paths and ancestor badges from the original scans", () => {
    const index = buildFileTreeStatusIndex([
      { path: "a/b.ts", index: "A", working_dir: "M" },
      { path: "a/deleted.ts", index: "D", working_dir: " " },
      { path: "ab/other.ts", index: "M", working_dir: " " },
      { path: "root.ts", index: " ", working_dir: "?" },
      { path: "a/b.ts", index: "D", working_dir: " " },
    ]);
    expect(index.statusByPath.get("a/b.ts")).toBe("git-added");
    expect(index.statusByPath.get("a/deleted.ts")).toBe("git-deleted");
    expect(index.statusByPath.get("root.ts")).toBe("git-added");
    expect(index.badgeByDir.get("a")).toEqual({ modified: 1, added: 1 });
    expect(index.badgeByDir.get("ab")).toEqual({ modified: 1, added: 0 });
    expect(index.badgeByDir.get("")).toEqual({ modified: 2, added: 2 });
    expect(index.badgeByDir.get("missing")).toBeUndefined();
  });

  it("leaves an unmodified path with no status and no ancestor badge", () => {
    const index = buildFileTreeStatusIndex([{ path: "clean.ts", index: " ", working_dir: " " }]);
    expect(index.statusByPath.get("clean.ts")).toBeNull();
    expect(index.badgeByDir.get("")).toBeUndefined();
  });
});

describe("DirectoryRequests (upstream cases)", () => {
  const deferred = () => {
    let resolve = () => {};
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    return { promise, resolve };
  };

  it("waits for one request per directory while others load independently", async () => {
    const requests = new DirectoryRequests();
    const gate = deferred();
    let calls = 0;
    let complete = false;
    const first = requests.run("/a", async () => {
      calls++;
      await gate.promise;
      complete = true;
    });
    const second = requests.run("/a", async () => {
      calls++;
    });
    expect(second).toBe(first);
    await requests.run("/b", async () => {
      calls++;
    });
    expect(calls).toBe(2);
    expect(complete).toBe(false);
    expect(requests.has("/a")).toBe(true);
    gate.resolve();
    await second;
    expect(complete).toBe(true);
    expect(requests.has("/a")).toBe(false);
  });

  it("lets a forced refresh supersede old reads without losing the new slot", async () => {
    const requests = new DirectoryRequests();
    const oldGate = deferred();
    const newGate = deferred();
    const published: string[] = [];
    const first = requests.run("/a", async (current) => {
      await oldGate.promise;
      if (current()) published.push("old");
    });
    await Promise.resolve();
    const second = requests.run(
      "/a",
      async (current) => {
        await newGate.promise;
        if (current()) published.push("new");
      },
      true,
    );
    oldGate.resolve();
    await first;
    expect(requests.has("/a")).toBe(true);
    expect(published).toEqual([]);
    newGate.resolve();
    await second;
    expect(published).toEqual(["new"]);
  });

  it("rejects old completions on a scope change and leaves a retryable slot after failure", async () => {
    const requests = new DirectoryRequests();
    const gate = deferred();
    let published = false;
    const first = requests.run("/a", async (current) => {
      await gate.promise;
      published = current();
    });
    await Promise.resolve();
    requests.clear();
    gate.resolve();
    await first;
    expect(published).toBe(false);
    await expect(
      requests.run("/a", async () => {
        throw new Error("offline");
      }),
    ).rejects.toThrow("offline");
    expect(requests.has("/a")).toBe(false);
    await requests.run("/a", async (current) => {
      published = current();
    });
    expect(published).toBe(true);
  });
});

describe("path disambiguation (upstream cases)", () => {
  it("normalizes Windows paths without losing drive roots", () => {
    expect(normalizeFilePath("C:\\Users\\Bohdan Triapitsyn\\projects\\openchamber\\")).toBe(
      "C:/Users/Bohdan Triapitsyn/projects/openchamber",
    );
    expect(normalizeFilePath("C:/")).toBe("C:/");
    expect(normalizeFilePath("\\\\server\\share\\project")).toBe("//server/share/project");
  });

  it("gives same-named paths the shortest folder run that tells them apart", () => {
    const folders = getDisambiguatingFolders([
      "README.md",
      "docs/README.md",
      "packages/ui/src/index.ts",
      "packages/web/src/index.ts",
      "src/App.tsx",
    ]);
    expect(Object.fromEntries(folders)).toEqual({
      "docs/README.md": "docs",
      "packages/ui/src/index.ts": "ui/src",
      "packages/web/src/index.ts": "web/src",
    });
  });

  it("shows all folders of a path that ends inside another", () => {
    const folders = getDisambiguatingFolders(["a/README.md", "x/a/README.md"]);
    expect(folders.get("a/README.md")).toBe("a");
    expect(folders.get("x/a/README.md")).toBe("x/a");
  });

  it("leaves a root-level path with no folder of its own", () => {
    const folders = getDisambiguatingFolders(["README.md", "other/README.md"]);
    expect(folders.has("README.md")).toBe(false);
    expect(folders.get("other/README.md")).toBe("other");
  });
});
