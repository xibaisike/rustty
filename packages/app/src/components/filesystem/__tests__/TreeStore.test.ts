import { describe, expect, test, vi } from "vitest";
import { TreeStore } from "../TreeStore";
import type { FileTreePage } from "../../../utils/fileApi";

const entry = (path: string, type: "directory" | "file" = "file") => ({
  name: path.split("/").pop()!,
  path,
  type,
  mtime: "now",
});

describe("TreeStore", () => {
  test("loads, appends pages, and reuses a collapsed cache", async () => {
    const pages: FileTreePage[] = [
      { path: "", entries: [entry("src", "directory")], nextCursor: "next" },
      { path: "", entries: [entry("README.md")], nextCursor: undefined },
    ];
    const loader = vi.fn(async (_path: string, opts?: { cursor?: string }) =>
      opts?.cursor ? pages[1] : pages[0],
    );
    const store = new TreeStore(loader);
    await store.load("");
    expect(store.getDirectory("")?.entries).toHaveLength(1);
    await store.appendPage("");
    expect(store.getDirectory("")?.entries).toHaveLength(2);
    store.setExpanded("src", true);
    await vi.waitFor(() => expect(store.getDirectory("src")).toBeDefined());
    store.setExpanded("src", false);
    store.setExpanded("src", true);
    await Promise.resolve();
    expect(loader).toHaveBeenCalledTimes(3);
  });

  test("captures per-directory errors and supports retry", async () => {
    const loader = vi
      .fn()
      .mockRejectedValueOnce(new Error("denied"))
      .mockResolvedValueOnce({ path: "src", entries: [] });
    const store = new TreeStore(loader);
    await store.load("src");
    expect(store.getDirectory("src")?.error?.message).toBe("denied");
    await store.load("src", { force: true });
    expect(store.getDirectory("src")?.error).toBeUndefined();
  });

  test("clears cached directories and selection when navigation root changes", async () => {
    const store = new TreeStore(async (path) => ({
      path,
      entries: [entry(`${path || "root"}/item`)],
    }));
    await store.load("old");
    store.setSelected("old/item");
    store.setExpanded("old", true);

    store.reset();

    expect(store.getDirectory("old")).toBeUndefined();
    expect(store.getSnapshot().selected).toBeNull();
    expect(store.getSnapshot().expanded.size).toBe(0);
  });

  test("invalidates expanded and collapsed parents, including rename sources", async () => {
    const loader = vi.fn(async (path: string) => ({ path, entries: [] }));
    const store = new TreeStore(loader);
    await store.load("");
    await store.load("src");
    store.setExpanded("src", true);
    await Promise.resolve();
    store.setExpanded("src", false);
    store.invalidateForEvent({ kind: "modify", path: "src/a.ts" });
    expect(store.getDirectory("src")?.stale).toBe(true);
    store.invalidateForEvent({
      kind: "rename",
      path: "dst/a.ts",
      oldPath: "src/a.ts",
    });
    expect(store.getDirectory("src")?.stale).toBe(true);
    store.setExpanded("src", true);
    await Promise.resolve();
    store.invalidateForEvent({ kind: "resync-required", path: "" });
    await vi.waitFor(() => expect(loader.mock.calls.length).toBeGreaterThan(2));
  });
});
