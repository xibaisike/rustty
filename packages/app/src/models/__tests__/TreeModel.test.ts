import { describe, expect, test, vi } from "vitest";
import type { FileTreePage } from "../../utils/fileApi";
import { TreeModel } from "../TreeModel";

const emptyPage = (path: string): FileTreePage => ({ path, entries: [] });

describe("TreeModel.pruneUnder", () => {
  test("drops expanded keys equal to or under the path, keeping lookalikes and unrelated keys", async () => {
    const model = new TreeModel(async (path) => emptyPage(path));
    model.setExpanded("docs", true);
    model.setExpanded("docs/plans", true);
    model.setExpanded("docs/plans/deep", true);
    model.setExpanded("docs-archive", true);
    model.setExpanded("src", true);
    await Promise.resolve();

    model.pruneUnder("docs");

    const { expanded } = model.getSnapshot();
    expect(expanded.has("docs")).toBe(false);
    expect(expanded.has("docs/plans")).toBe(false);
    expect(expanded.has("docs/plans/deep")).toBe(false);
    // Segment-boundary matching: "docs-archive" is not under "docs".
    expect(expanded.has("docs-archive")).toBe(true);
    expect(expanded.has("src")).toBe(true);
  });

  test("clears a selection equal to or under the path", async () => {
    const model = new TreeModel(async (path) => emptyPage(path));
    model.setExpanded("docs", true);
    await Promise.resolve();

    model.setSelected("docs");
    model.pruneUnder("docs");
    expect(model.getSnapshot().selected).toBeNull();

    model.setSelected("docs/guide.md");
    model.pruneUnder("docs");
    expect(model.getSnapshot().selected).toBeNull();
  });

  test("keeps a selection outside the pruned subtree", async () => {
    const model = new TreeModel(async (path) => emptyPage(path));
    model.setExpanded("docs", true);
    model.setSelected("src/a.ts");
    await Promise.resolve();

    model.pruneUnder("docs");

    expect(model.getSnapshot().selected).toBe("src/a.ts");
  });

  test("publishes exactly once, swaps the snapshot, and leaves the directories cache intact", async () => {
    const model = new TreeModel(async (path) => emptyPage(path));
    await model.load("docs");
    model.setExpanded("docs", true);
    await Promise.resolve();
    const before = model.getSnapshot();
    const listener = vi.fn();
    model.subscribe(listener);

    model.pruneUnder("docs");

    expect(listener).toHaveBeenCalledTimes(1);
    expect(model.getSnapshot()).not.toBe(before);
    // Stale cache entries survive pruning; the caller force-reloads parents.
    expect(model.getDirectory("docs")).toBeDefined();
    expect(model.getDirectory("docs")?.entries).toEqual([]);
  });

  test("prunes nothing unrelated when the path matches no state", async () => {
    const model = new TreeModel(async (path) => emptyPage(path));
    model.setExpanded("src", true);
    model.setSelected("src/a.ts");
    await Promise.resolve();
    const listener = vi.fn();
    model.subscribe(listener);

    model.pruneUnder("docs");

    expect(model.getSnapshot().expanded.has("src")).toBe(true);
    expect(model.getSnapshot().selected).toBe("src/a.ts");
    // Still one publication, so subscribers observe a consistent snapshot.
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
