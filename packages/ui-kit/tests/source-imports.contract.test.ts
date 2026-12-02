// Shipped-source import contract (openspec/specs/ui-kit/spec.md: "Consumer
// Integration Contract" — the kit ships TypeScript source and the consumer's
// Vite/Tailwind pipeline compiles it).
//
// The kit is not built before it is consumed: consumers compile `src/` as-is.
// Every package that `src/` imports therefore has to reach the consumer's
// module graph. A package declared only as a devDependency of the kit is
// never installed for a consumer, so the consumer's build dies on a bare
// specifier it cannot resolve.
//
// The one exception is the kit's own name: `@ttyx/ui-kit` resolves through the
// package's own exports map (the `monaco` subpath seam), not through a
// dependency.
//
// Rule: a bare import in the shipped source resolves only if the package is
// a runtime `dependency` (the kit ships it) or a `peerDependency` (the
// consumer provides it deliberately, e.g. react, react-dom, tailwindcss,
// react-icons).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const manifest = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
) as {
  name: string;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.tsx?$/.test(path)) out.push(path);
  }
  return out;
}

/** The package a specifier belongs to: `@scope/name/sub` → `@scope/name`. */
function packageOf(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}

/** A module specifier, not prose that happens to contain "require"/"from". */
const MODULE_SPECIFIER = /^[@a-zA-Z][\w@./-]*$/;

/** Bare specifiers only: relative paths and builtins resolve on their own. */
function bareImports(source: string): string[] {
  const out: string[] = [];
  for (const match of source.matchAll(
    /(?:from|import|require)\s*\(?\s*["']([^"']+)["']/g,
  )) {
    const specifier = match[1];
    if (specifier.startsWith(".") || specifier.startsWith("/")) continue;
    if (specifier.startsWith("node:")) continue;
    // The scan is textual, so it also sees prose: a message like
    // `fail("... window.require")` reads as an import. Keep only specifiers
    // shaped like a module name.
    if (!MODULE_SPECIFIER.test(specifier)) continue;
    out.push(specifier);
  }
  return out;
}

describe("shipped-source import contract", () => {
  const imported = new Map<string, string[]>();
  for (const file of sourceFiles(join(root, "src"))) {
    for (const specifier of bareImports(readFileSync(file, "utf8"))) {
      const pkg = packageOf(specifier);
      const sources = imported.get(pkg) ?? [];
      sources.push(file.slice(root.length + 1));
      imported.set(pkg, sources);
    }
  }

  it("imports bare packages from the shipped source", () => {
    // Guards the sweep below against silently scanning nothing: the source
    // really does import React, the base-ui primitives and the DnD runtime.
    expect(imported.size).toBeGreaterThan(5);
  });

  for (const [pkg, sources] of imported) {
    it(`"${pkg}" ships with the kit or is a consumer peer`, () => {
      if (pkg === manifest.name) return; // self-reference via the exports map
      const runtime =
        pkg in (manifest.dependencies ?? {}) ||
        pkg in (manifest.peerDependencies ?? {});
      const where = [...new Set(sources)].join(", ");
      const why =
        pkg in (manifest.devDependencies ?? {})
          ? "is only a devDependency"
          : "is not declared at all";
      expect(
        runtime,
        `"${pkg}" is imported by ${where} but ${why} — the consumer compiles ` +
          "the kit from source and never installs it, so their build fails on " +
          `the bare specifier. Declare it in "dependencies" (the kit ships it) ` +
          'or in "peerDependencies" (the consumer provides it).',
      ).toBe(true);
    });
  }
});
