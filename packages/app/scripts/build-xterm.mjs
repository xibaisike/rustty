// Builds the vendored xterm.js engine (deps/xterm.js git submodule) that the
// app links against via local link: dependencies.
//
//   pnpm run build:xterm           install deps if missing, then build
//
// Outputs (gitignored inside the submodule checkout):
//   deps/xterm.js/lib/xterm.mjs        ESM bundle (consumed through package "module")
//   deps/xterm.js/lib/xterm.js         CJS bundle (package "main")
//   deps/xterm.js/addons/addon-*/lib/addon-*.mjs   ESM addon bundles
// Source css/xterm.css and typings/xterm.d.ts are consumed directly.
// (ESM-only output for addons, matching what the app bundles.)

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const appRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const depsRoot = path.resolve(appRoot, "../../deps/xterm.js");

function fail(message) {
  console.error(`build:xterm failed: ${message}`);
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

function run(args) {
  const result = runNpm(args);
  if (result.error) {
    fail(
      `could not run "npm ${args.join(" ")}" in ${depsRoot}: ${result.error.message}`,
    );
  }
  if (result.status !== 0) {
    fail(
      `"npm ${args.join(" ")}" failed in ${depsRoot} (exit ${result.status})`,
    );
  }
}

if (!existsSync(path.join(depsRoot, "package.json"))) {
  fail(
    `vendored xterm.js repo not found at ${depsRoot} (run "git submodule update --init")`,
  );
}

if (!existsSync(path.join(depsRoot, "node_modules"))) {
  console.log("[build:xterm] installing deps/xterm.js dependencies...");
  run(["ci"]);
}

// tsc emits intermediates bundlers consume; esbuild_all emits lib/*.mjs for
// core and every addon; webpack adds the core CJS bundle lib/xterm.js.
console.log("[build:xterm] compiling vendored xterm.js...");
run(["run", "build"]);
run(["run", "esbuild"]);
run(["run", "package"]);
// Per-addon webpack emits the CJS addon bundles (lib/addon-*.js).
run(["run", "package", "-ws"]);

// Upstream injects the "typings" field at publish time (bin/publish.js); the
// raw checkout ships typings/*.d.ts without the pointer, so stamp it here —
// without it TS cannot resolve addon types through the package manifest.
for (const addon of readdirSync(path.join(depsRoot, "addons"))) {
  if (!addon.startsWith("addon-")) continue;
  const pkgPath = path.join(depsRoot, "addons", addon, "package.json");
  const typings = `typings/${addon}.d.ts`;
  if (!existsSync(path.join(depsRoot, "addons", addon, typings))) continue;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
  if (!pkg.typings) {
    pkg.typings = typings;
    writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + "\n");
  }
}

if (!existsSync(path.join(depsRoot, "lib/xterm.mjs"))) {
  fail(`${depsRoot}/lib/xterm.mjs did not materialize`);
}
console.log("[build:xterm] vendored engine ready.");
