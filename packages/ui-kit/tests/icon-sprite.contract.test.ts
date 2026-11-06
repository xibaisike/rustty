// Lean-sprite contract (openspec/changes/add-ui-kit task 3.3; spec: "Icon
// Sprite System" / "Adding an icon is a scan-and-regenerate step"). Runs the
// generator against the kit sources and asserts: it exits without warnings,
// the committed sprite is exactly what the scan produces (so no glyph can
// linger unused), and every sprite key is actually referenced in `src/` —
// or explicitly consumer-registered in the generator (spec: the sprite
// contains "the used glyphs, plus explicitly registered custom glyphs").
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { iconSpriteData } from "../src/icon/sprite";

const root = resolve(__dirname, "..");
const spritePath = join(root, "src/icon/sprite.ts");

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      if (entry !== "node_modules") out.push(...sourceFiles(full));
    } else if (/\.(tsx?)$/.test(entry) && full !== spritePath) {
      out.push(full);
    }
  }
  return out;
}

/** Names registered for consumers in the generator script (no kit source
 *  uses them itself). Parsed from the script so the two cannot drift. */
function consumerRegisteredNames(): Set<string> {
  const script = readFileSync(join(root, "scripts/generate-icon-sprite.mjs"), "utf8");
  const match = script.match(/const consumerRegisteredNames = \[([\s\S]*?)\]/);
  const names = new Set<string>();
  if (!match) return names;
  for (const entry of match[1].matchAll(/"([a-z0-9-]+)"/g)) {
    names.add(entry[1]);
  }
  return names;
}

describe("icon sprite generator", () => {
  it("regenerates the committed sprite with no warnings", () => {
    const before = readFileSync(spritePath, "utf8");

    const run = spawnSync(process.execPath, ["scripts/generate-icon-sprite.mjs"], {
      cwd: root,
      encoding: "utf8",
    });

    expect(run.stderr).toBe("");
    expect(run.status).toBe(0);
    expect(run.stdout).not.toMatch(/⚠/);
    // Regenerating must be a no-op: the committed sprite is the scan result.
    expect(readFileSync(spritePath, "utf8")).toBe(before);
  });

  it("contains only glyphs referenced by kit sources or consumer-registered", () => {
    const sources = sourceFiles(join(root, "src"))
      .map((file) => readFileSync(file, "utf8"))
      .join("\n");
    const registered = consumerRegisteredNames();

    const names = Object.keys(iconSpriteData);
    expect(names.length).toBeGreaterThan(0);
    for (const name of names) {
      const used =
        sources.includes(`"${name}"`) ||
        sources.includes(`'${name}'`) ||
        registered.has(name);
      expect(
        used,
        `sprite glyph "${name}" is neither referenced in src/ nor consumer-registered`,
      ).toBe(true);
    }
  });
});
