import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, readdir, readFile, realpath } from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import { dirname, join, relative, sep } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workspace = dirname(dirname(root.slice(0, -1)));
const manifest = JSON.parse(
  await readFile(join(root, "runtime-manifest.json")),
);
const pkg = JSON.parse(await readFile(join(root, "package.json")));

async function filesIn(directory) {
  const files = [];
  for (const name of await readdir(directory)) {
    const path = join(directory, name);
    const stat = await lstat(path);
    assert.equal(stat.isSymbolicLink(), false, path);
    if (stat.isDirectory()) files.push(...(await filesIn(path)));
    else files.push(relative(root, path));
  }
  return files.sort();
}

test("imported snapshot and companions retain their recorded hashes", async () => {
  for (const [file, expected] of Object.entries(manifest.files)) {
    const data = await readFile(join(root, file));
    assert.equal(
      createHash("sha256").update(data).digest("hex"),
      expected,
      file,
    );
  }
  const runtime = await filesIn(join(root, "lib"));
  assert.deepEqual(
    runtime,
    Object.keys(manifest.files)
      .filter((file) => file.startsWith("lib/"))
      .sort(),
  );
});

test("metadata, NLS, and all subprocess entries have relocated paths", async () => {
  assert.equal(pkg.type, "module");
  assert.equal(pkg.version, manifest.runtimeVersion);
  assert.equal(pkg.distro, manifest.runtimeDistro);
  assert.match(manifest.sourceRevision, /^[0-9a-f]{40}$/);
  assert.equal(
    JSON.parse(await readFile(join(root, "product.json"))).licenseName,
    "MIT",
  );
  for (const entry of [
    "lib/bootstrap-fork.js",
    "lib/server-main.js",
    "lib/server-cli.js",
    "lib/vs/workbench/api/node/extensionHostProcess.js",
    "lib/vs/platform/files/node/watcher/watcherMain.js",
    "lib/vs/platform/terminal/node/ptyHostMain.js",
    "web/nls.messages.json",
    "web/nls.keys.json",
    "LICENSE.txt",
    "ThirdPartyNotices.txt",
    "cglicenses.json",
  ])
    assert.ok(manifest.files[entry], entry);
  assert.deepEqual(await filesIn(join(root, "web")), [
    "web/nls.keys.json",
    "web/nls.messages.json",
  ]);
  await assert.rejects(lstat(join(root, "web/workbench/workbench.html")), {
    code: "ENOENT",
  });
  await assert.rejects(lstat(join(root, "lib/cli")), { code: "ENOENT" });
  await assert.rejects(lstat(join(root, "build")), { code: "ENOENT" });
});

test("literal dependency closure is declared and resolves inside ttyx", async () => {
  const declared = { ...pkg.dependencies, ...pkg.optionalDependencies };
  const optional = new Set(["electron", "vsda"]);
  assert.equal(
    Object.keys(declared).some((name) => name.startsWith("@hermes/")),
    false,
  );
  for (const file of (await filesIn(join(root, "lib"))).filter((file) =>
    file.endsWith(".js"),
  )) {
    const source = await readFile(join(root, file), "utf8");
    const expressions = [
      /^import\s+[^\n]*?\sfrom\s+["']([^"']+)["']/gm,
      /^import\s+["']([^"']+)["']/gm,
      /\b(?:import|require\d*|importAMDNodeModule)\s*\(\s*["']([^"']+)["']/g,
    ];
    const require = createRequire(join(root, file));
    for (const expression of expressions) {
      for (const match of source.matchAll(expression)) {
        const name = match[1];
        if (
          isBuiltin(name) ||
          name.startsWith(".") ||
          name.startsWith("/") ||
          optional.has(name)
        )
          continue;
        const packageName = name.startsWith("@")
          ? name.split("/").slice(0, 2).join("/")
          : name.split("/")[0];
        assert.ok(declared[packageName], `${file}: undeclared ${name}`);
        if (
          pkg.optionalDependencies?.[packageName] &&
          process.platform !== "win32"
        )
          continue;
        const resolved = await realpath(require.resolve(name));
        assert.ok(resolved.startsWith(workspace + sep), `${name}: ${resolved}`);
      }
    }
  }
});

test("host-native dependencies load and ripgrep is executable", async () => {
  const require = createRequire(join(root, "package.json"));
  for (const name of [
    "@vscode/spdlog",
    "node-pty",
    "native-watchdog",
    "kerberos",
    "@parcel/watcher",
    "@vscode/deviceid",
  ]) {
    assert.ok(require(name), name);
  }
  const { stdout } = await promisify(execFile)(
    require("@vscode/ripgrep").rgPath,
    ["--version"],
    { timeout: 5000 },
  );
  assert.match(stdout, /ripgrep/);
});

test("real loader imports away from the source checkout", async () => {
  const entry = new URL("../../lib/server-main.js", import.meta.url).href;
  const code = `const mod = await import(${JSON.stringify(entry)}); const api = await mod.loadCodeWithNls(); if (typeof api.createServer !== 'function' || typeof api.spawnCli !== 'function') process.exit(1); process.exit(0);`;
  const env = { ...process.env };
  delete env.NODE_PATH;
  const { stderr } = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "-e", code],
    { cwd: "/tmp", env, timeout: 30000 },
  );
  assert.equal(stderr, "");
});
