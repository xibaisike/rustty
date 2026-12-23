import { describe, expect, it } from "vitest";
import {
  absoluteRootedPath,
  BUILTIN_ROOT,
  GLOBAL_ROOT,
  rootedPath,
} from "../src/services/roots.js";

const roots = {
  extensionsRoot: "/srv/extensions",
  builtinRoot: "/srv/package/extensions",
};

describe("the extension roots", () => {
  it("reads the root a path names", () => {
    expect(rootedPath("$GLOBAL/a.b-1.0.0")).toEqual({
      marker: GLOBAL_ROOT,
      rest: "a.b-1.0.0",
    });
    expect(rootedPath("$BUILTIN/git")).toEqual({
      marker: BUILTIN_ROOT,
      rest: "git",
    });
  });

  it("reads no root from a path that names none", () => {
    expect(rootedPath("/srv/extensions/a.b-1.0.0")).toBeNull();
    expect(rootedPath("a.b-1.0.0")).toBeNull();
  });

  it("resolves a rooted path to the path on disk", () => {
    expect(absoluteRootedPath("$GLOBAL/a.b-1.0.0", roots)).toBe(
      "/srv/extensions/a.b-1.0.0",
    );
    expect(absoluteRootedPath("$BUILTIN/git", roots)).toBe(
      "/srv/package/extensions/git",
    );
  });

  it("resolves no path when the root is unknown", () => {
    expect(absoluteRootedPath("$GLOBAL/a.b-1.0.0", {})).toBeNull();
    expect(absoluteRootedPath("$BUILTIN/git", roots)).not.toBeNull();
    expect(absoluteRootedPath("/srv/extensions/a.b-1.0.0", roots)).toBeNull();
  });
});
