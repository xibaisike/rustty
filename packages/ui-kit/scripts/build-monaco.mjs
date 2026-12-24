// Builds the kit's monaco static artifact from the vendored repo.
//
//   pnpm run build:monaco           full run: build @vscode/monaco-lsp-client and
//                                   deps/monaco-editor, then refresh
//   pnpm run build:monaco -- --skip-build
//                                   reuse the existing deps build output
//
// Outputs (gitignored):
//   dist/monaco/vs/                 the full AMD bundle: loader, editor core,
//                                   per-language chunks, language services, workers
// Outputs (committed, generated-into-src like tokens.generated.css):
//   src/monaco/monaco.d.ts          typings so the kit type-checks without any
//                                   monaco-editor package in node_modules
//
// Consumers serve dist/monaco/... ; the kit never bundles monaco into their
// JavaScript pipeline (see openspec "Code Editor Surface" / "Monaco Artifact
// Build" requirements in changes/add-monaco-code-editor).

import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const kitRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const depsRoot = path.resolve(kitRoot, "../../deps/monaco-editor");
const outDir = path.join(depsRoot, "out/monaco-editor");
const minVs = path.join(outDir, "min/vs");
const artifactDir = path.join(kitRoot, "dist/monaco");
const typingsDest = path.join(kitRoot, "src/monaco/monaco.d.ts");
const skipBuild = process.argv.includes("--skip-build");

function fail(message) {
  console.error(`build:monaco failed: ${message}`);
  process.exit(1);
}

// On Windows npm is npm.cmd, which is not executable on its own: since Node
// 20.12.2/22 (CVE-2024-27980) spawning a .cmd without a shell throws EINVAL,
// which surfaced here as an instant `status: null` failure with no output.
// Route through cmd.exe there; keep the direct spawn elsewhere so args are
// still passed verbatim.
function runNpm(args) {
  if (process.platform === "win32") {
    return spawnSync("cmd.exe", ["/c", "npm", ...args], {
      cwd: depsRoot,
      stdio: "inherit",
      windowsHide: true,
    });
  }
  return spawnSync("npm", args, {
    cwd: depsRoot,
    stdio: "inherit",
    shell: false,
  });
}

if (!existsSync(path.join(depsRoot, "package.json"))) {
  fail(`vendored monaco-editor repo not found at ${depsRoot}`);
}

if (!skipBuild) {
  console.log("[build:monaco] building @vscode/monaco-lsp-client...");
  const lspResult = runNpm(["run", "build-lsp"]);
  if (lspResult.error)
    fail(`could not run npm in ${depsRoot}: ${lspResult.error.message}`);
  if (lspResult.status !== 0) fail("@vscode/monaco-lsp-client build failed");

  console.log(
    "[build:monaco] building vendored monaco-editor (this can take several minutes)...",
  );
  const monacoResult = runNpm(["run", "build-monaco-editor"]);
  if (monacoResult.error)
    fail(`could not run npm in ${depsRoot}: ${monacoResult.error.message}`);
  if (monacoResult.status !== 0) fail("vendored monaco-editor build failed");
}

if (!existsSync(path.join(minVs, "loader.js"))) {
  fail(
    `${minVs} is incomplete (no loader.js). ` +
      `Run 'pnpm run build:monaco' without --skip-build, or 'npm run build-monaco-editor' in deps/monaco-editor.`,
  );
}

rmSync(artifactDir, { recursive: true, force: true });
mkdirSync(artifactDir, { recursive: true });
cpSync(minVs, path.join(artifactDir, "vs"), { recursive: true });

mkdirSync(path.dirname(typingsDest), { recursive: true });
copyFileSync(path.join(outDir, "monaco.d.ts"), typingsDest);

function dirSizeBytes(dir) {
  let total = 0;
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const p = path.join(current, entry.name);
      if (entry.isDirectory()) walk(p);
      else total += statSync(p).size;
    }
  };
  walk(dir);
  return total;
}

const bytes = dirSizeBytes(artifactDir);
console.log(
  `[build:monaco] artifact ready: ${artifactDir} (${(bytes / 1024 / 1024).toFixed(1)} MB), ` +
    `typings refreshed at ${typingsDest}`,
);
