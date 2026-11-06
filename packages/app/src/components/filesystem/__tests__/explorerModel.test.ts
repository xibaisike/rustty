import { describe, expect, test } from "vitest";
import { TreeStore } from "../TreeStore";
import type { FileTreePage } from "../../../utils/fileApi";
import {
  buildTree,
  collectPending,
  errorPath,
  loadMorePath,
  sentinelTarget,
} from "../explorerModel";

function page(entries: Array<{ path: string; name: string; type: "file" | "directory" }>, nextCursor?: string): FileTreePage {
  return {
    path: "",
    entries: entries.map((e) => ({ ...e, mtime: "2026-01-01T00:00:00Z" })),
    nextCursor,
  };
}

describe("explorer sentinel model", () => {
  test("sentinel paths round-trip through the interceptor", () => {
    expect(sentinelTarget(loadMorePath("src"))).toEqual({
      kind: "load-more",
      directory: "src",
    });
    expect(sentinelTarget(errorPath(""))).toEqual({
      kind: "error",
      directory: "",
    });
    expect(sentinelTarget("src/app.ts")).toBeNull();
    expect(sentinelTarget("not-ttyx-load-more:x")).toBeNull();
  });

  test("a paginated directory gains a trailing load-more row", () => {
    const store = new TreeStore(async (path) =>
      path === ""
        ? page(
            [{ path: "a.ts", name: "a.ts", type: "file" }],
            "cursor-2",
          )
        : page([]),
    );
    return store.load("").then(() => {
      const nodes = buildTree(store.getSnapshot(), "");
      expect(nodes.map((n) => n.name)).toEqual(["a.ts", "Load more"]);
      const sentinel = nodes[1]!;
      expect(sentinel.type).toBe("other");
      expect(sentinel.path).toBe(loadMorePath(""));
    });
  });

  test("appendPage consumes the cursor and the sentinel disappears", async () => {
    let appended = false;
    const store = new TreeStore(async (path) => {
      if (path === "" && !appended) {
        appended = true;
        return page(
          [{ path: "a.ts", name: "a.ts", type: "file" }],
          "cursor-2",
        );
      }
      return page([{ path: "b.ts", name: "b.ts", type: "file" }]);
    });
    await store.load("");
    await store.appendPage("");
    const nodes = buildTree(store.getSnapshot(), "");
    expect(nodes.map((n) => n.name)).toEqual(["a.ts", "b.ts"]);
  });

  test("a failed directory gains an inline error sentinel without discarding loaded siblings", async () => {
    const store = new TreeStore(async (path) => {
      if (path === "") {
        return page([{ path: "dir", name: "dir", type: "directory" }]);
      }
      throw new Error("boom");
    });
    await store.load("");
    store.setExpanded("dir", true);
    // The nested load is async; wait for it to settle and fail.
    await new Promise((resolve) => setTimeout(resolve, 0));
    const snapshot = store.getSnapshot();
    const rootNodes = buildTree(snapshot, "");
    const dirNode = rootNodes[0]!;
    expect(dirNode.children).toBeDefined();
    const errorNode = dirNode.children!.find((c) => c.type === "other");
    expect(errorNode).toBeTruthy();
    expect(errorNode!.name).toContain("boom");
    expect(errorNode!.path).toBe(errorPath("dir"));
    // The root's own rows are intact (siblings not discarded).
    expect(rootNodes.map((n) => n.name)).toEqual(["dir"]);
  });

  test("retry sentinel resolves to the failed directory for a forced load", async () => {
    let attempts = 0;
    const store = new TreeStore(async (path, opts) => {
      if (path !== "dir") return page([{ path: "dir", name: "dir", type: "directory" }]);
      attempts += 1;
      if (attempts === 1 && !opts?.cursor) throw new Error("boom");
      return page([{ path: "dir/ok.ts", name: "ok.ts", type: "file" }]);
    });
    await store.load("");
    store.setExpanded("dir", true);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(
      buildTree(store.getSnapshot(), "")[0]!.children!.some((c) =>
        c.path.startsWith("!ttyx-error:"),
      ),
    ).toBe(true);
    const target = sentinelTarget(errorPath("dir"))!;
    expect(target.directory).toBe("dir");
    await store.load(target.directory, { force: true });
    const childrenAfterRetry = buildTree(store.getSnapshot(), "")[0]!.children!;
    expect(childrenAfterRetry.map((c) => c.name)).toEqual(["ok.ts"]);
  });

  test("directories sort before files and pending loads surface in pendingPaths", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const store = new TreeStore(async (path) => {
      if (path === "") {
        return page([
          { path: "zeta.ts", name: "zeta.ts", type: "file" },
          { path: "alpha", name: "alpha", type: "directory" },
          { path: "beta.ts", name: "beta.ts", type: "file" },
        ]);
      }
      await gate;
      return page([]);
    });
    await store.load("");
    store.setExpanded("alpha", true);
    const pendingDuring = collectPending(store.getSnapshot());
    expect(pendingDuring).toContain("alpha");
    const nodes = buildTree(store.getSnapshot(), "");
    expect(nodes.map((n) => n.name)).toEqual(["alpha", "beta.ts", "zeta.ts"]);
    release();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(collectPending(store.getSnapshot())).toEqual([]);
  });
});
