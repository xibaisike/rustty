// Contract assertions for the monaco editor capability: the subpath export
// exists, the build script is registered, and — the "Lazy Monaco Load Seam"
// spec's bundle isolation scenario made checkable — nothing in the main
// barrel references monaco, so importing the kit cannot pull editor code.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..");

describe("monaco packaging contract", () => {
  it("exposes the editor surface at the ./monaco subpath", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.exports["./monaco"]).toBeDefined();
    expect(pkg.exports["./monaco"].default).toContain("src/monaco");
    expect(existsSync(path.join(root, "src/monaco/index.ts"))).toBe(true);
  });

  it("registers the artifact build scripts", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    expect(pkg.scripts["build:monaco"]).toContain("build-monaco.mjs");
    expect(pkg.scripts.build).toContain("build:monaco");
    expect(existsSync(path.join(root, "scripts/build-monaco.mjs"))).toBe(true);
  });

  it("keeps the main barrel free of monaco", () => {
    const barrel = readFileSync(path.join(root, "src/index.ts"), "utf8");
    expect(barrel).not.toMatch(/monaco/i);
  });

  it("ships no monaco npm dependency anywhere in the kit manifest", () => {
    const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
    const all = Object.keys({
      ...pkg.dependencies,
      ...pkg.devDependencies,
      ...pkg.peerDependencies,
    });
    expect(all.some((name) => name.includes("monaco"))).toBe(false);
  });
});
