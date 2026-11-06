import { describe, expect, it } from "vitest";

import { cn } from "../src/lib/utils";

describe("cn", () => {
  it("merges class lists and drops falsy values", () => {
    expect(cn("px-2", false, undefined, null, "text-sm")).toBe("px-2 text-sm");
  });

  it("resolves tailwind conflicts in favor of the later class", () => {
    expect(cn("px-2 py-1", "px-4")).toBe("py-1 px-4");
  });

  it("keeps kit oc-* utility classes (unknown to tailwind-merge)", () => {
    expect(cn("oc-raised typography-ui-label", "px-2")).toBe("oc-raised typography-ui-label px-2");
  });

  it("supports conditional objects and arrays", () => {
    expect(cn(["a", ["b", { c: true, d: false }]])).toBe("a b c");
  });
});
