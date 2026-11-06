#!/usr/bin/env node
/**
 * Story coverage contract (openspec/changes/add-ui-kit task 6.4; spec:
 * "Storybook Workbench" / "Primitive coverage is complete").
 *
 * Every component the kit's public entry exports must be exercised by at least
 * one story. Reads the export names out of `src/index.ts`, then checks each one
 * is used in `stories/` — as an element, as the story's `component`, or as a
 * member of a compound (`Dialog.Header` style).
 *
 * Usage: pnpm run storybook:coverage
 */

import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const entryPath = join(root, "src/index.ts");
const storiesDir = join(root, "stories");

/** `export { A, type B, C } from "./x"` -> [A, C] (type-only names dropped). */
function valueExports(source) {
  const names = [];
  const pattern = /export\s*\{([^}]*)\}/g;
  let match;
  while ((match = pattern.exec(source)) !== null) {
    for (const raw of match[1].split(",")) {
      const piece = raw.trim();
      if (!piece) continue;
      const asMatch = /^type\s|\btype\s/;
      if (asMatch.test(piece)) continue;
      const [name] = piece.split(/\s+as\s+/);
      if (name && /^[A-Z][A-Za-z0-9]*$/.test(name.trim())) names.push(name.trim());
    }
  }
  // `export const Foo = ...` / `export function Foo(...)`
  for (const decl of source.matchAll(/export\s+(?:const|function)\s+([A-Z][A-Za-z0-9]*)/g)) {
    names.push(decl[1]);
  }
  return [...new Set(names)];
}

function storySources(dir) {
  const files = [];
  const walk = (current) => {
    for (const entry of readdirSync(current)) {
      const full = join(current, entry);
      if (statSync(full).isDirectory()) walk(full);
      else if (/\.stories\.tsx?$/.test(entry)) files.push(full);
    }
  };
  walk(dir);
  return files.map((file) => ({ file, text: readFileSync(file, "utf8") }));
}

const entry = readFileSync(entryPath, "utf8");
const exported = valueExports(entry);
const sources = storySources(storiesDir);
const combined = sources.map((s) => s.text).join("\n");

const uncovered = exported.filter((name) => {
  const used =
    new RegExp(`<${name}[\\s/>.]`).test(combined) ||
    new RegExp(`component:\\s*${name}\\b`).test(combined) ||
    new RegExp(`\\b${name}\\.[A-Za-z]`).test(combined);
  return !used;
});

console.log(`${sources.length} story files, ${exported.length} component exports from the entry`);

if (uncovered.length > 0) {
  console.error(`\nNo story exercises these exports:`);
  for (const name of uncovered) console.error(`  - ${name}`);
  process.exit(1);
}

console.log(`Every exported component has a story.`);
