// Style-entry dependency contract (openspec/specs/ui-kit/spec.md: "Consumer
// Integration Contract" — the kit ships a CSS entry the consumer's Tailwind
// pipeline compiles).
//
// The kit's style entry composes bare `@import "pkg"` specifiers (Tailwind
// itself, the animation sheet). The consumer compiles that entry from source,
// so every bare specifier must reach the consumer's module graph: a package
// declared only as a devDependency of the kit is never installed for a
// consumer, and the resolution dies with
// `Can't resolve 'pkg' in 'packages/ui-kit/src'` — a failure that only shows
// up where the kit's own dev install is absent (registry installs, the
// consumer fixture, the Docker/Tauri builds), never in the kit's own tree.
//
// Rule: a bare `@import` in the kit's published CSS resolves only if the
// package is a runtime `dependency` (shipped with the kit) or a
// `peerDependency` (the consumer provides it deliberately, e.g. tailwindcss).
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");
const manifest = JSON.parse(
  readFileSync(join(root, "package.json"), "utf8"),
) as {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...cssFiles(path));
    else if (path.endsWith(".css")) out.push(path);
  }
  return out;
}

/** Bare specifiers only: relative paths resolve inside the kit's own tree. */
function bareImports(css: string): string[] {
  const out: string[] = [];
  // Comments show usage examples (`@import "@ttyx/ui-kit/styles.css";`) that
  // are not real imports — scan the sheet without them.
  const sheet = css.replace(/\/\*[\s\S]*?\*\//g, "");
  for (const match of sheet.matchAll(/@import\s+(?:url\()?["']([^"']+)["']/g)) {
    const specifier = match[1];
    if (specifier.startsWith(".") || specifier.startsWith("/")) continue;
    out.push(specifier);
  }
  return out;
}

describe("style entry dependency contract", () => {
  const imported = new Map<string, string[]>();
  for (const file of cssFiles(join(root, "src"))) {
    for (const specifier of bareImports(readFileSync(file, "utf8"))) {
      const sources = imported.get(specifier) ?? [];
      sources.push(file.slice(root.length + 1));
      imported.set(specifier, sources);
    }
  }

  it("ships normal variable WOFF2 fonts and their licences locally", () => {
    const entry = readFileSync(join(root, "src/styles.css"), "utf8");
    for (const [name, family, weights] of [
      ["epilogue", "Epilogue", "100 900"],
      ["jetbrains-mono", "JetBrains Mono", "100 800"],
    ]) {
      const font = readFileSync(join(root, `assets/fonts/${name}-latin.woff2`));
      expect(font.toString("ascii", 0, 4)).toBe("wOF2");
      expect(
        readFileSync(join(root, `assets/fonts/${name}-OFL.txt`), "utf8"),
      ).toContain("SIL OPEN FONT LICENSE");
      expect(entry).toContain(`font-family: "${family}"`);
      expect(entry).toContain(`font-weight: ${weights}`);
      expect(entry).toContain(`url("../assets/fonts/${name}-latin.woff2")`);
    }
    expect(entry).toContain("font-display: swap");
    expect(entry).not.toContain("fonts.googleapis.com");
  });

  it("imports bare packages from the style entry", () => {
    // Guards the sweep below against silently scanning nothing: the entry
    // really does compose Tailwind and the animation sheet.
    expect([...imported.keys()].sort()).toEqual([
      "tailwindcss",
      "tw-animate-css",
    ]);
  });

  for (const [specifier, sources] of imported) {
    it(`"${specifier}" ships with the kit or is a consumer peer`, () => {
      const runtime =
        specifier in (manifest.dependencies ?? {}) ||
        specifier in (manifest.peerDependencies ?? {});
      const where = sources.join(", ");
      const why =
        specifier in (manifest.devDependencies ?? {})
          ? "is only a devDependency"
          : "is not declared at all";
      expect(
        runtime,
        `"${specifier}" is imported by ${where} but ${why} — a consumer never ` +
          "installs it, so their Tailwind build fails with " +
          `"Can't resolve '${specifier}'". Declare it in "dependencies" (the kit ships it) ` +
          'or in "peerDependencies" (the consumer provides it).',
      ).toBe(true);
    });
  }
});
