import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { createRequire, isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../", import.meta.url));
const workspace = dirname(dirname(root.slice(0, -1)));
const manifest = JSON.parse(
  await readFile(join(root, "runtime-manifest.json")),
);
const pkg = JSON.parse(await readFile(join(root, "package.json")));
// Dependencies resolve from the store path behind the symlinked package.
async function findWorkerRoot() {
  for (const name of [
    "vscode-server-worker",
    `vscode-server-worker-${process.platform}-${process.arch}`,
  ]) {
    const candidate = join(root, "node_modules", "@rustty", name);
    try {
      await lstat(join(candidate, "package.json"));
      return await realpath(candidate);
    } catch {}
  }
  return undefined;
}
const workerRoot = await findWorkerRoot();
const worker = workerRoot
  ? JSON.parse(await readFile(join(workerRoot, "package.json")))
  : undefined;

const NODE_ENTRIES = [
  "out/bootstrap-fork.js",
  "out/server-main.js",
  "out/server-cli.js",
  "out/vs/workbench/api/node/extensionHostProcess.js",
  "out/vs/platform/files/node/watcher/watcherMain.js",
  "out/vs/platform/terminal/node/ptyHostMain.js",
];

const WORKER_TARGETS = ["darwin-arm64", "darwin-x64", "linux-x64", "win32-x64"];

// Loaded lazily and absent from the published worker: Windows-only modules, the
// optional signing modules, the Electron branch and the encoding guesser.
const LAZY_MODULES = new Set([
  "@vscode/windows-process-tree",
  "@vscode/windows-registry",
  "@vscode/vsce-sign",
  "electron",
  "jschardet",
  "vsda",
]);

test("shipped files retain their recorded hashes", async () => {
  for (const [file, expected] of Object.entries(manifest.files)) {
    const data = await readFile(join(root, file));
    assert.equal(
      createHash("sha256").update(data).digest("hex"),
      expected,
      file,
    );
  }
});

test("package metadata describes one runtime", async () => {
  assert.equal(pkg.type, "module");
  assert.equal(pkg.version, manifest.runtimeVersion);
  assert.equal(pkg.distro, manifest.runtimeDistro);
  assert.match(manifest.sourceRevision, /^[0-9a-f]{40}$/);
  for (const target of WORKER_TARGETS) {
    const name = `@rustty/vscode-server-worker-${target}`;
    assert.equal(
      pkg.optionalDependencies?.[name],
      `${manifest.workerPackageVersion}-${target}`,
      name,
    );
  }
  assert.equal(
    JSON.parse(await readFile(join(root, "product.json"))).licenseName,
    "MIT",
  );
  for (const file of [
    "product.json",
    "LICENSE.txt",
    "ThirdPartyNotices.txt",
    "cglicenses.json",
  ])
    assert.ok(manifest.files[file], file);
});

test("the installed worker describes the same runtime", {
  skip: !workerRoot,
}, async () => {
  const target = `${process.platform}-${process.arch}`;
  const name = `@rustty/vscode-server-worker-${target}`;
  assert.equal(worker.name, name);
  assert.equal(worker.version, pkg.optionalDependencies?.[name]);
  const product = JSON.parse(
    await readFile(join(workerRoot, "product.json"), "utf8"),
  );
  assert.equal(product.version, manifest.runtimeVersion);
  assert.equal(product.commit, manifest.sourceRevision);
  for (const entry of NODE_ENTRIES)
    assert.ok((await lstat(join(workerRoot, entry))).isFile(), entry);
});

test("modules the node bundles load are declared and resolve inside ttyx", {
  skip: !workerRoot,
}, async () => {
  const declared = { ...worker.dependencies, ...worker.optionalDependencies };
  const expressions = [
    /^import\s+[^\n]*?\sfrom\s+["']([^"']+)["']/gm,
    /^import\s+["']([^"']+)["']/gm,
    /\b(?:import|require\d*|importAMDNodeModule)\s*\(\s*["']([^"']+)["']/g,
  ];
  for (const entry of NODE_ENTRIES) {
    const file = join(workerRoot, entry);
    const source = await readFile(file, "utf8");
    const require = createRequire(file);
    for (const expression of expressions) {
      for (const match of source.matchAll(expression)) {
        const name = match[1];
        if (isBuiltin(name) || name.startsWith(".") || name.startsWith("/"))
          continue;
        const packageName = name.startsWith("@")
          ? name.split("/").slice(0, 2).join("/")
          : name.split("/")[0];
        if (LAZY_MODULES.has(packageName)) continue;
        assert.ok(declared[packageName], `${entry}: undeclared ${name}`);
        const resolved = await realpath(require.resolve(name));
        assert.ok(resolved.startsWith(workspace + sep), `${name}: ${resolved}`);
      }
    }
  }
});

test("host-native dependencies load and ripgrep is executable", {
  skip: !workerRoot,
}, async () => {
  const require = createRequire(join(workerRoot, "package.json"));
  for (const name of [
    "@vscode/spdlog",
    "node-pty",
    "kerberos",
    "@parcel/watcher",
    "@vscode/deviceid",
  ]) {
    assert.ok(require(name), name);
  }
  const { stdout } = await promisify(execFile)(
    require("@vscode/ripgrep-universal").rgPath,
    ["--version"],
    { timeout: 5000 },
  );
  assert.match(stdout, /ripgrep/);
});

test("real loader imports away from the source checkout", {
  skip: !workerRoot,
}, async (t) => {
  const data = await mkdtemp(join(tmpdir(), "ttyx-runtime-loader-"));
  t.after(() => rm(data, { recursive: true, force: true }));
  const entry = pathToFileURL(join(workerRoot, "out/server-main.js")).href;
  const code = `process.argv = [process.execPath, "server-main.js", "--server-data-dir", ${JSON.stringify(data)}, "--user-data-dir", ${JSON.stringify(join(data, "user"))}, "--extensions-dir", ${JSON.stringify(join(data, "extensions"))}]; const mod = await import(${JSON.stringify(entry)}); const api = await mod.loadCodeWithNls(); if (typeof api.createServer !== 'function' || typeof api.spawnCli !== 'function') process.exit(1); process.exit(0);`;
  const env = { ...process.env };
  delete env.NODE_PATH;
  const { stderr } = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "-e", code],
    { cwd: "/tmp", env, timeout: 30000 },
  );
  assert.equal(stderr, "");
});
