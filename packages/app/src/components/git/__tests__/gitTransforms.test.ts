import { describe, expect, test } from "vitest";
import type { ChangeEntry } from "../../../utils/gitApi";
import { changesAsList, changesAsTree } from "../gitTransforms";

describe("change presentations", () => {
  test("deterministically toggles between list and nested tree without losing states", () => {
    const entries: ChangeEntry[] = [
      { path: "src/z.ts", oldPath: null, states: ["staged", "unstaged"] },
      { path: "README.md", oldPath: null, states: ["untracked"] },
      { path: "src/lib/a.ts", oldPath: "src/a.ts", states: ["staged"] },
    ];
    expect(changesAsList(entries).map((entry) => entry.path)).toEqual([
      "README.md",
      "src/lib/a.ts",
      "src/z.ts",
    ]);
    const tree = changesAsTree(entries);
    expect(tree.map((node) => node.name)).toEqual(["src", "README.md"]);
    const src = tree[0];
    expect(src.type).toBe("directory");
    if (src.type === "directory") {
      expect(src.children.map((node) => node.name)).toEqual(["lib", "z.ts"]);
      const file = src.children[1];
      expect(file.type === "file" && file.change.states).toEqual([
        "staged",
        "unstaged",
      ]);
    }
    expect(entries[0].path).toBe("src/z.ts");
  });
});
