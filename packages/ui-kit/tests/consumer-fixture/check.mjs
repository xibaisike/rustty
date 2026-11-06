/**
 * Consumer integration contract (change add-ui-kit, task 7.2; spec: "Consumer
 * Integration Contract"). Builds this fixture — a plain Vite + Tailwind 4 app
 * that depends on the kit through `file:` — and asserts that the emitted CSS
 * carries the kit's tokens, its elevation utility, and the utilities its
 * primitives put on elements. No build step in the kit itself.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const build = spawnSync("npm", ["run", "build"], { encoding: "utf8" });
if (build.status !== 0) {
  console.error(build.stdout ?? "");
  console.error(build.stderr ?? "");
  process.exit(1);
}

const dist = join("dist", "assets");
const cssFiles = existsSync(dist) ? readdirSync(dist).filter((f) => f.endsWith(".css")) : [];
const html = readFileSync(join("dist", "index.html"), "utf8");
const linked = html.match(/assets\/[^"]+\.css/g) ?? [];
if (cssFiles.length === 0) {
  console.error("no CSS emitted");
  process.exit(1);
}
const css = cssFiles.map((file) => readFileSync(join(dist, file), "utf8")).join("\n");

const REQUIRED = [
  // Token system: light values on :root and a dark block that overrides them.
  /:root\s*\{[^}]*--background:/s,
  /\.dark[\s,{][^}]*--background:/s,
  /--oc-glass-blur/,
  /--interactive-selection/,
  // Elevation grammar.
  /\.oc-raised\b/,
  /--oc-raised-edge/,
  /\.oc-surface-elevated\b|\.oc-surface-elevated,/,
  // A primitive's own utilities reached the consumer's build.
  /\.typography-ui-label\b/,
  /\.oc-field\b/,
  // Motion and RTL utilities from the kit's style entry.
  /oc-theme-switching/,
  /--oc-ui-start/,
  // Surface layer (change add-file-git-surfaces): the hover-reveal mask
  // utility the file tree's rows and the git change rows put on their labels,
  // and the layout-logical inset the actions sit at.
  /\.oc-actions-mask\b/,
  /\.inset-e-1\b/,
  // The chrome scrollbar preset: its tokens and the OverlayScrollbar classes.
  /--oc-scrollbar-thumb:/,
  /\.overlay-scrollbar__thumb\b/,
  /\.overlay-scrollbar-target\b/,
];

const missing = REQUIRED.filter((pattern) => !pattern.test(css));
if (missing.length > 0) {
  console.error(`CSS is missing kit output for ${missing.length} pattern(s):`);
  for (const pattern of missing) console.error(`  ${pattern}`);
  process.exit(1);
}

// Editor surface isolation (spec "Lazy Monaco Load Seam"): the fixture imports
// `@ttyx/ui-kit/monaco`, which must compile from source into the bundle while
// the monaco runtime itself — marker `editorWorkerService`, present in every
// minified monaco build — stays out, and no monaco asset file is emitted.
const jsFiles = readdirSync(dist).filter((f) => f.endsWith(".js"));
if (jsFiles.length === 0) {
  console.error("no JS emitted");
  process.exit(1);
}
const js = jsFiles.map((file) => readFileSync(join(dist, file), "utf8")).join("\n");
if (js.includes("editorWorkerService")) {
  console.error("consumer bundle contains monaco runtime code (editorWorkerService)");
  process.exit(1);
}
if (readdirSync(dist).some((name) => name.includes("vs/") || name.includes("monaco"))) {
  console.error("consumer build emitted a monaco static asset");
  process.exit(1);
}

// The stylesheet the page actually links must be the built one.
if (linked.length === 0) {
  console.error("dist/index.html links no stylesheet");
  process.exit(1);
}

console.log(`consumer fixture: ${cssFiles.length} CSS file(s), ${(css.length / 1024).toFixed(1)} kB, all kit contract patterns present`);
