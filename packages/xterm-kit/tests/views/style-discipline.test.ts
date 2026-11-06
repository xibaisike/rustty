/**
 * Style discipline guard (harness style-breakage fix, 2026-10-26).
 *
 * Two SILENT failure modes cost a full diagnosis round — pin both:
 *
 * 1. Tailwind v4 arbitrary-value ambiguity: `text-[var(--token)]` emits
 *    `color:` (never `font-size:`) and `font-[var(--token)]` emits
 *    `font-weight:` (never `font-family:`). The kit's SIZE tokens
 *    (--xk-text-micro/-meta/-markdown/-code) and FONT tokens
 *    (--xk-font-mono) must therefore use the typed forms
 *    `text-(length:--token)` / `font-(family-name:--token)`; the ambiguous
 *    bracket form degrades to a no-op and text silently falls back to 16px.
 *
 * 2. Source registration must stay intact: the harness loses EVERY kit
 *    utility if kit.css's `@source` for src/ disappears (the consumer's
 *    automatic scan never covers this package).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SRC_DIR = join(import.meta.dirname, "..", "..", "src");
const VIEWS_DIR = join(SRC_DIR, "views");

function viewSources(): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(VIEWS_DIR)) {
    if (name.endsWith(".tsx") || name.endsWith(".ts")) {
      out.set(name, readFileSync(join(VIEWS_DIR, name), "utf8"));
    }
  }
  return out;
}

describe("tailwind v4 discipline", () => {
  it("size tokens never use the ambiguous text-[var()] form", () => {
    const offenders: string[] = [];
    for (const [name, source] of viewSources()) {
      for (const token of ["--xk-text-micro", "--xk-text-meta", "--xk-text-markdown", "--xk-text-code"]) {
        if (source.includes(`text-[var(${token})]`)) {
          offenders.push(`${name}: text-[var(${token})] (use text-(length:${token}))`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("font tokens never use the ambiguous font-[var()] form", () => {
    const offenders: string[] = [];
    for (const [name, source] of viewSources()) {
      const matches = source.match(/font-\[var\(--xk-font-[a-z]+\)\]/g) ?? [];
      for (const match of matches) offenders.push(`${name}: ${matches.length > 1 ? "…" : ""}${match}`);
    }
    expect(offenders).toEqual([]);
  });

  it("kit.css keeps a @source covering the kit's own src/ tree", () => {
    const kitCss = readFileSync(join(SRC_DIR, "style", "kit.css"), "utf8");
    const sourceLines = kitCss.split("\n").filter((line) => line.trim().startsWith("@source"));
    expect(sourceLines.length).toBeGreaterThan(0);
    // The src/ tree must be covered (the whole point — consumers never scan us).
    expect(sourceLines.some((line) => line.includes("../**/"))).toBe(true);
  });
});
