// Guards the emitted `dist` against drifting off the Safari 14.1 floor
// (vite.config.ts `build.target` + the safari14CompatCss plugin). Run after a
// build: `pnpm run check:safari14`.
//
// CSS: `@layer` is fatal — Safari 14 drops unknown at-rules together with
// everything inside them — so the flattened sheet may not contain any.
// color functions may only appear behind a `@supports` guard that names them;
// a few properties that Safari 14 ignores are reported as known degradations.
//
// JS: esbuild owns syntax downleveling, so the check only looks for the one
// thing it cannot lower: lookbehind regex literals. They parse at module load
// on Safari 14 and kill the whole chunk. (marked's lookbehind usages are
// strings inside a try/catch feature test, not literals.)
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";
import postcss from "postcss";

const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const assetsDir = path.join(appDir, "dist/assets");

/** Properties Safari 14 ignores; each is cosmetic and accepted for now. */
const KNOWN_CSS_DEGRADATIONS = [
  [":has(", "rules dropped (rail radii, overlay-scrollbar padding, MAX view)"],
  ["overflow:clip", "clipped overflow renders as visible"],
  ["overscroll-behavior", "scroll chaining / rubber-band still happens"],
  ["scrollbar-width", "ignored; the custom overlay scrollbar still applies"],
  ["text-wrap:balance", "headings wrap greedily"],
];

/** APIs the bundle calls that Safari 14 lacks; polyfilled in src/polyfills.ts. */
const INVENTORY_APIS = [
  "structuredClone",
  "Object.hasOwn",
  "requestIdleCallback",
  ".at(",
];

const failures = [];
const warnings = [];

async function cssFiles() {
  const names = await readdir(assetsDir);
  return names.filter((name) => name.endsWith(".css"));
}

async function jsFiles() {
  const names = await readdir(assetsDir);
  return names.filter((name) => name.endsWith(".js"));
}

function supportsGuard(node, feature) {
  for (let parent = node.parent; parent; parent = parent.parent) {
    if (parent.type === "atrule" && parent.name === "supports") {
      if (
        typeof parent.params === "string" &&
        parent.params.includes(feature)
      ) {
        return true;
      }
    }
  }
  return false;
}

async function checkCss(file) {
  const css = await readFile(path.join(assetsDir, file), "utf8");
  const root = postcss.parse(css, { from: file });

  root.walkAtRules((rule) => {
    if (rule.name === "layer") {
      failures.push(
        `${file}: @layer survives (${rule.params || "anonymous"}) — Safari 14 would drop the block`,
      );
    }
  });

  root.walkDecls((decl) => {
    const report = (feature, advice) => {
      if (decl.value.includes(feature) && !supportsGuard(decl, feature)) {
        failures.push(
          `${file}: ${decl.prop} uses ${feature} outside @supports (${advice})`,
        );
      }
    };
    report("color-mix(", "Safari 14 needs the pre-mixed fallback");
    if (decl.value.includes("oklch(")) {
      failures.push(
        `${file}: ${decl.prop} still uses oklch() — lightningcss should have converted it`,
      );
    }
    if (
      decl.value.includes("dvh") &&
      decl.prop !== "--oc-visual-viewport-height"
    ) {
      failures.push(
        `${file}: ${decl.prop} uses dvh — declare a vh fallback (Safari 14 has no dvh)`,
      );
    }
  });

  for (const [needle, note] of KNOWN_CSS_DEGRADATIONS) {
    const count = css.split(needle).length - 1;
    if (count > 0) warnings.push(`${file}: ${count}× ${needle} — ${note}`);
  }
}

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (typeof node.type === "string") visit(node);
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" || key === "start" || key === "end" || key === "loc")
      continue;
    if (value && typeof value === "object") walk(value, visit);
  }
}

async function checkJs(file) {
  const code = await readFile(path.join(assetsDir, file), "utf8");
  const ast = acorn.parse(code, {
    ecmaVersion: "latest",
    sourceType: "module",
  });
  walk(ast, (node) => {
    if (node.type !== "Literal" || !node.regex) return;
    if (/\(\?<[=!]/.test(node.regex.pattern)) {
      failures.push(
        `${file}: lookbehind regex literal /${node.regex.pattern}/${node.regex.flags} — Safari 14 throws SyntaxError at load`,
      );
    }
  });

  const found = INVENTORY_APIS.filter((api) => code.includes(api));
  if (found.length > 0) {
    console.log(`  ${file}: ${found.join(", ")}`);
  }
}

const css = await cssFiles();
const js = await jsFiles();
if (css.length === 0 || js.length === 0) {
  console.error(
    "check:safari14: dist/assets is empty — run `pnpm run build` first.",
  );
  process.exit(1);
}

for (const file of css) await checkCss(file);

console.log("JS API inventory (polyfilled in src/polyfills.ts):");
for (const file of js) await checkJs(file);

if (warnings.length > 0) {
  console.log("\nKnown Safari 14.1 degradations:");
  for (const warning of warnings) console.log(`  - ${warning}`);
}

if (failures.length > 0) {
  console.error("\nSafari 14.1 compatibility failures:");
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

console.log("\ncheck:safari14: dist meets the Safari 14.1 floor.");
