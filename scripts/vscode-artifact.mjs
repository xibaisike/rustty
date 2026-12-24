#!/usr/bin/env node
// Stages the self-contained VS Code backend the desktop shell bundles.
//
// `packages/vscode` cannot be bundled directly: pnpm links its dependencies
// with directory symlinks, and Tauri drops symlinked directories while copying
// resources, so the packaged runtime would resolve no dependency at all. A
// hoisted production deploy keeps only file symlinks (`.bin` entries), which
// Tauri copies by content. The official Node.js runtime the worker was built
// against is staged beside it under `runtime/node`.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const BUILD = join(ROOT, "out-artifacts", "vscode");
const NODE_CACHE = join(ROOT, "out-artifacts", ".cache", "node");
const TARGET = join(ROOT, "vscode-artifact");
const STAGING = join(ROOT, "vscode-artifact.staging");
const PLACEHOLDER = ".gitkeep";
const DEFAULT_NODE_VERSION = "24.22.3";
const SUPPORTED_TARGETS = [
  "linux-x64",
  "darwin-x64",
  "darwin-arm64",
  "win32-x64",
];
const TARGET_TRIPLES = {
  "x86_64-unknown-linux-gnu": "linux-x64",
  "x86_64-apple-darwin": "darwin-x64",
  "aarch64-apple-darwin": "darwin-arm64",
  "x86_64-pc-windows-msvc": "win32-x64",
};
const WORKER_MODULES = [
  "@vscode/spdlog",
  "node-pty",
  "kerberos",
  "@parcel/watcher",
  "@vscode/deviceid",
];

function hostTarget() {
  return `${process.platform}-${process.arch}`;
}

function resolveTarget() {
  const index = process.argv.indexOf("--target");
  const requested =
    (index !== -1 ? process.argv[index + 1] : undefined) ??
    process.env.TTYX_VSCODE_TARGET ??
    process.env.TAURI_ENV_TARGET_TRIPLE ??
    process.env.RUSTTY_TARGET;
  const target = requested
    ? (TARGET_TRIPLES[requested] ?? requested)
    : hostTarget();
  if (!SUPPORTED_TARGETS.includes(target)) {
    throw new Error(
      `Unsupported VS Code artifact target ${requested ?? target}: supported targets are ${SUPPORTED_TARGETS.join(", ")}`,
    );
  }
  const host = hostTarget();
  if (target !== host) {
    throw new Error(
      `Cannot stage the VS Code artifact for ${target} on ${host}: the worker's native modules are built for the target, so stage on the target platform and architecture`,
    );
  }
  return target;
}

function pnpmInvocation() {
  const execPath = process.env.npm_execpath;
  if (execPath && /\.[cm]?js$/.test(execPath)) {
    return { command: process.execPath, prefix: [execPath], shell: false };
  }
  if (process.platform === "win32") {
    return { command: "pnpm.cmd", prefix: [], shell: true };
  }
  return { command: "pnpm", prefix: [], shell: false };
}

function runPnpm(args, description) {
  const { command, prefix, shell } = pnpmInvocation();
  const result = spawnSync(command, [...prefix, ...args], {
    cwd: ROOT,
    shell,
    stdio: "inherit",
    env: {
      ...process.env,
      // kerberos 2.1.1 cannot work on macOS as published: its darwin prebuild
      // is broken, and building from source still fails because the default
      // kerberos_use_rtld=true makes src/unix/kerberos_gss.cc dlopen() the
      // hardcoded Linux SONAMEs "libgssapi_krb5.so.2"/"libkrb5.so.3", which
      // do not exist on macOS. Force a source build and switch to
      // compile-time linking against macOS's bundled Heimdal dylibs
      // (node-gyp reads the override from npm_config_*). Other platforms
      // keep the prebuild.
      ...(process.platform === "darwin"
        ? {
            npm_config_build_from_source: "kerberos",
            npm_config_kerberos_use_rtld: "false",
          }
        : {}),
    },
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`${description} exited with ${result.status}`);
  }
}

function build() {
  runPnpm(["--filter", "@ttyx/vscode", "build"], "pnpm build");
}

function deploy(nodeVersion) {
  runPnpm(
    [
      "--filter",
      "@ttyx/vscode",
      "deploy",
      "--prod",
      "--optional",
      "--legacy",
      "--config.node-linker=hoisted",
      `--config.node-version=${nodeVersion}`,
      // pnpm's side-effects cache (on by default) reuses a previously built
      // native package instead of running its install script again. A store
      // populated by an earlier install can therefore hand us kerberos's
      // broken darwin prebuild even though we asked for a source build. Turn
      // the cache off for this deploy on macOS so the install script really
      // runs; other platforms keep the fast cached path.
      ...(process.platform === "darwin" ? ["--no-side-effects-cache"] : []),
      STAGING,
    ],
    "pnpm deploy",
  );
}

const MACH_O_MAGICS = new Set([
  "feedface",
  "cefaedfe",
  "feedfacf",
  "cffaedfe",
  "cafebabe",
  "bebafeca",
  "cafebabf",
  "bfbafeca",
]);

function isMachO(file) {
  const header = Buffer.alloc(4);
  const fd = openSync(file, "r");
  try {
    return (
      readSync(fd, header, 0, header.length, 0) === header.length &&
      MACH_O_MAGICS.has(header.toString("hex"))
    );
  } finally {
    closeSync(fd);
  }
}

// `pnpm deploy` reuses whatever the pnpm store already built, so a store
// populated by a plain `pnpm install` (without the build-from-source
// override in runPnpm) hands us kerberos's broken darwin prebuild. Rebuild
// from source when the staged copy is not a Mach-O; a fresh deploy already
// builds from source, so this only fires for a polluted store.
function ensureDarwinKerberos() {
  if (process.platform !== "darwin") return;
  const directory = join(STAGING, "node_modules", "kerberos");
  const binary = join(directory, "build", "Release", "kerberos.node");
  if (!existsSync(binary) || isMachO(binary)) return;
  console.log(
    "Rebuilding kerberos from source (staged prebuild is not a Mach-O)...",
  );
  rmSync(join(directory, "build"), { recursive: true, force: true });
  const result = spawnSync("npx", ["-y", "node-gyp", "rebuild"], {
    cwd: directory,
    stdio: "inherit",
    // Same override as runPnpm: link against macOS's Heimdal dylibs instead
    // of dlopen()ing the hardcoded Linux SONAMEs, or the rebuilt addon still
    // cannot load.
    env: { ...process.env, npm_config_kerberos_use_rtld: "false" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `node-gyp rebuild for kerberos exited with ${result.status}`,
    );
  }
  if (!existsSync(binary) || !isMachO(binary)) {
    throw new Error(
      `Rebuilding kerberos did not produce a Mach-O binary at ${binary}`,
    );
  }
}

function requireFile(path, description) {
  if (!statSync(path, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${description} is missing: ${path}`);
  }
}

function requireDirectory(path, description) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`${description} is missing: ${path}`);
  }
}

function readManifest(directory, description) {
  const path = join(directory, "package.json");
  let text;
  try {
    text = readFileSync(path, "utf8");
  } catch {
    throw new Error(`${description} has no readable package.json: ${path}`);
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(
      `${description} has an unreadable package.json: ${error.message}`,
    );
  }
}

function stringList(value) {
  if (Array.isArray(value)) return value;
  return value === undefined ? [] : [value];
}

function copyWorkerOverride(source, destination) {
  requireDirectory(source, "TTYX_VSCODE_WORKER_DIR");
  rmSync(destination, { recursive: true, force: true });
  mkdirSync(dirname(destination), { recursive: true });
  cpSync(source, destination, { recursive: true, dereference: true });
}

function removeWorkerCliShims(staging) {
  const bin = join(staging, "node_modules", ".bin");
  if (!statSync(bin, { throwIfNoEntry: false })?.isDirectory()) {
    return;
  }
  for (const entry of readdirSync(bin)) {
    if (/^vscode-server(?:\.(?:cmd|ps1))?$/i.test(entry)) {
      rmSync(join(bin, entry), { force: true });
    }
  }
}

function validateWorker(root, target, { source = root } = {}) {
  const manifest = readManifest(root, "VS Code worker");
  const [platform, arch] = target.split("-");
  const os = stringList(manifest.os);
  const cpu = stringList(manifest.cpu);
  if (os.length > 0 || cpu.length > 0) {
    if (!os.includes(platform) || !cpu.includes(arch)) {
      throw new Error(
        `VS Code worker at ${source} targets os=${JSON.stringify(os)} cpu=${JSON.stringify(cpu)}, not ${target}; install @rustty/vscode-server-worker-${target}, stage on the target, or set TTYX_VSCODE_WORKER_DIR to a ${target} build`,
      );
    }
  } else {
    const match = /^(?:vscode-server-worker|vscode-server)-(.+)$/.exec(
      basename(source),
    );
    if (!match || match[1] !== target) {
      throw new Error(
        `VS Code worker at ${source} declares no os/cpu metadata and its directory name does not identify the ${target} target; name the directory vscode-server-${target} or use a published worker package`,
      );
    }
  }
  requireFile(join(root, "product.json"), "VS Code worker product.json");
  requireDirectory(join(root, "extensions"), "VS Code worker extensions");
  for (const relative of [
    "out/server-main.js",
    "out/server-cli.js",
    "out/bootstrap-fork.js",
    "out/vs/workbench/api/worker/extensionHostWorkerMain.js",
    "out/vs/platform/files/node/watcher/watcherMain.js",
    "out/vs/platform/terminal/node/ptyHostMain.js",
  ]) {
    requireFile(join(root, relative), `VS Code worker ${relative}`);
  }
  return manifest;
}

function selectWorker(staging, target) {
  const scope = join(staging, "node_modules", "@rustty");
  const canonical = join(scope, "vscode-server-worker");
  const platformSpecific = join(scope, `vscode-server-worker-${target}`);
  const override = process.env.TTYX_VSCODE_WORKER_DIR;
  if (override) {
    copyWorkerOverride(override, canonical);
    return {
      root: canonical,
      manifest: validateWorker(canonical, target, { source: override }),
    };
  }
  if (existsSync(platformSpecific)) {
    copyWorkerOverride(platformSpecific, canonical);
    rmSync(platformSpecific, { recursive: true, force: true });
    return {
      root: canonical,
      manifest: validateWorker(canonical, target, { source: platformSpecific }),
    };
  }
  if (!existsSync(canonical)) {
    throw new Error(
      `No VS Code worker package was staged for ${target}; add @rustty/vscode-server-worker-${target} to packages/vscode optionalDependencies or set TTYX_VSCODE_WORKER_DIR to a built ${target} worker distribution`,
    );
  }
  return {
    root: canonical,
    manifest: validateWorker(canonical, target),
  };
}

// `pnpm deploy` honours .gitignore, so the build output in `out-artifacts`
// never reaches the staged package on its own.
function copyBuildOutput() {
  const files = [
    ["server.mjs", join("server", "server.mjs")],
    ["relay.js", join("server", "relay.js")],
    ["pipe.js", join("server", "pipe.js")],
    ["gallery.js", join("server", "gallery.js")],
    [
      join("scripts", "facade-package.js"),
      join("scripts", "facade-package.js"),
    ],
    ["product.json", "product.json"],
  ];
  for (const [source, target] of files) {
    const from = join(BUILD, source);
    requireFile(from, `VS Code build output ${source}`);
    const to = join(STAGING, target);
    mkdirSync(dirname(to), { recursive: true });
    copyFileSync(from, to);
  }

  const facade = join(BUILD, "extensions", "ttyx-language-facade");
  for (const relative of ["package.json", join("out", "extension.js")]) {
    requireFile(
      join(facade, relative),
      `VS Code build output ttyx-language-facade/${relative}`,
    );
  }
  const facadeTarget = join(STAGING, "extensions", "ttyx-language-facade");
  rmSync(facadeTarget, { recursive: true, force: true });
  cpSync(facade, facadeTarget, { recursive: true, dereference: true });

  if (!existsSync(join(STAGING, "package.json"))) {
    copyFileSync(join(BUILD, "package.json"), join(STAGING, "package.json"));
  }
}

function binaryName(platform) {
  return platform === "win32" ? "node.exe" : "node";
}

// Node.js's dist archives do not use process.platform's spelling on Windows:
// they are published as `node-v24.22.3-win-x64.zip` (and `win-arm64.zip`,
// `win-x64.7z`), never `node-v24.22.3-win32-x64.zip`. Building the archive
// name from process.platform therefore produced a filename that does not
// exist, and checksumFor failed on the Windows release runner with
// "SHASUMS256.txt has no entry for node-v24.22.3-win32-x64.zip". The
// directory inside the archive follows the same naming, so this mapping
// drives both the download and the extracted member path.
function nodeDistPlatform(platform) {
  return platform === "win32" ? "win" : platform;
}

// Root directory inside the archive, e.g. `node-v24.22.3-win-x64` or
// `node-v24.22.3-linux-x64`.
function nodeArchiveRoot(version, platform, arch) {
  return `node-v${version}-${nodeDistPlatform(platform)}-${arch}`;
}

// What to fetch from the Node.js dist directory for a target. The returned
// string is both the URL path and the SHASUMS256.txt entry.
//
// Unix targets ship as `.tar.xz` tarballs, with the binary at
// `<archiveRoot>/bin/node`. Windows is different in a way that matters here:
// the dist directory publishes the executable on its own, as
// `win-<arch>/node.exe`, right next to the zips. Downloading that directly
// avoids unpacking anything, which is fortunate, because the zip route could
// never have worked on the Windows release runner:
//
//   - `tar` there resolves to Git for Windows' GNU tar, which reads the
//     `D:\...` archive path as a remote `host:path` and dies with
//     "tar: Cannot connect to D: resolve failed" (GNU tar's `-f` treats a
//     colon before the first slash as rsh syntax), and
//   - GNU tar cannot read zip archives in the first place — it reports
//     "This does not look like a tar archive".
//
// The staged artifact is the same either way: extraction only ever kept
// node.exe out of the zip, so the standalone file yields an identical
// runtime/node/node.exe. CI still proves the binary is good, because
// verifyNodeBinary runs `--version` and validateWorkerRuntime loads the worker
// with it.
function nodeDistFile(version, platform, arch) {
  if (platform === "win32") {
    return `${nodeDistPlatform(platform)}-${arch}/node.exe`;
  }
  return `${nodeArchiveRoot(version, platform, arch)}.tar.xz`;
}

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function expectedNodeVersion(workerManifest) {
  const target = workerManifest.nativeBuild?.target;
  if (typeof target === "string" && /^\d+\.\d+\.\d+$/.test(target)) {
    return target;
  }
  return DEFAULT_NODE_VERSION;
}

// pnpm skips optional dependencies whose engines exclude the host Node, so
// the deployed worker's runtime version has to be named up front. Otherwise a
// build machine on a newer Node would deploy a package without the worker.
function workerNodeVersion(target) {
  const scope = join(ROOT, "packages", "vscode", "node_modules", "@rustty");
  const candidates = [];
  if (process.env.TTYX_VSCODE_WORKER_DIR) {
    candidates.push(process.env.TTYX_VSCODE_WORKER_DIR);
  }
  candidates.push(
    join(scope, "vscode-server-worker"),
    join(scope, `vscode-server-worker-${target}`),
  );
  for (const directory of candidates) {
    const manifestPath = join(directory, "package.json");
    if (!statSync(manifestPath, { throwIfNoEntry: false })?.isFile()) {
      continue;
    }
    try {
      return expectedNodeVersion(
        JSON.parse(readFileSync(manifestPath, "utf8")),
      );
    } catch {}
  }
  return DEFAULT_NODE_VERSION;
}

function verifyNodeBinary(binary, version) {
  const result = spawnSync(binary, ["--version"], { encoding: "utf8" });
  if (result.error) {
    throw new Error(
      `Cannot run Node.js binary ${binary}: ${result.error.message}`,
    );
  }
  const actual = result.stdout.trim();
  if (result.status !== 0 || actual !== `v${version}`) {
    throw new Error(
      `Expected Node.js v${version} at ${binary}, got ${actual || `exit ${result.status}`}: ${result.stderr.trim()}`,
    );
  }
}

async function fetchBytes(url) {
  const response = await fetch(url, {
    signal: AbortSignal.timeout(10 * 60 * 1000),
  });
  if (!response.ok) {
    throw new Error(`GET ${url} returned ${response.status}`);
  }
  return Buffer.from(await response.arrayBuffer());
}

async function downloadFile(url, destination) {
  mkdirSync(dirname(destination), { recursive: true });
  writeFileSync(destination, await fetchBytes(url));
}

async function checksumFor(version, archiveName, cacheDirectory) {
  const sumsPath = join(cacheDirectory, "SHASUMS256.txt");
  let text;
  if (existsSync(sumsPath)) {
    text = readFileSync(sumsPath, "utf8");
  } else {
    const url = `https://nodejs.org/dist/v${version}/SHASUMS256.txt`;
    text = (await fetchBytes(url)).toString("utf8");
    mkdirSync(cacheDirectory, { recursive: true });
    writeFileSync(sumsPath, text);
  }
  for (const line of text.split(/\r?\n/)) {
    const match = /^([0-9a-fA-F]{64})\s+(\S+)$/.exec(line.trim());
    if (match?.[2] === archiveName) {
      return match[1].toLowerCase();
    }
  }
  throw new Error(`SHASUMS256.txt has no entry for ${archiveName}`);
}

// Unpacks the Node.js runtime out of a `.tar.xz` dist tarball. Only used for
// Unix targets: Windows takes the standalone `node.exe` from the dist instead,
// so it never reaches this function (see nodeDistFile).
function extractNodeBinary(archivePath, destination, archiveRoot) {
  const name = "node";
  const temporary = join(dirname(destination), `.extract-${process.pid}`);
  rmSync(temporary, { recursive: true, force: true });
  mkdirSync(temporary, { recursive: true });
  try {
    const member = `${archiveRoot}/bin/node`;
    const result = spawnSync(
      "tar",
      ["-xJf", archivePath, "-C", temporary, "--strip-components=2", member],
      { encoding: "utf8" },
    );
    if (result.error) {
      throw new Error(
        `Cannot run tar to extract ${archivePath}: ${result.error.message}`,
      );
    }
    if (result.status !== 0) {
      throw new Error(
        `tar failed extracting ${archivePath}: ${(result.stderr || result.stdout).trim()}`,
      );
    }
    const extracted = join(temporary, name);
    if (!statSync(extracted, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Extracting ${archivePath} produced no ${name}`);
    }
    rmSync(destination, { force: true });
    renameSync(extracted, destination);
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
  chmodSync(destination, 0o755);
}

async function ensureNodeBinary(version, target) {
  const [platform, arch] = target.split("-");
  const name = binaryName(platform);
  const override = process.env.TTYX_NODE_BINARY;
  if (override) {
    requireFile(override, "TTYX_NODE_BINARY");
    verifyNodeBinary(override, version);
    return override;
  }

  const distFile = nodeDistFile(version, platform, arch);
  const cacheDirectory = join(NODE_CACHE, `v${version}`, target);
  const binaryPath = join(cacheDirectory, name);
  // On Windows the dist file is the executable itself, so it is cached under
  // its final name; elsewhere it is a tarball that still needs unpacking.
  const downloadPath =
    platform === "win32"
      ? binaryPath
      : join(cacheDirectory, basename(distFile));

  if (statSync(binaryPath, { throwIfNoEntry: false })?.isFile()) {
    const cached = spawnSync(binaryPath, ["--version"], { encoding: "utf8" });
    if (cached.status === 0 && cached.stdout.trim() === `v${version}`) {
      return binaryPath;
    }
    rmSync(binaryPath, { force: true });
  }

  const expected = await checksumFor(version, distFile, cacheDirectory);
  let downloadValid =
    statSync(downloadPath, { throwIfNoEntry: false })?.isFile() &&
    sha256(downloadPath) === expected;
  if (!downloadValid) {
    rmSync(downloadPath, { force: true });
    const url = `https://nodejs.org/dist/v${version}/${distFile}`;
    console.log(`Downloading ${distFile}`);
    await downloadFile(url, downloadPath);
    downloadValid = sha256(downloadPath) === expected;
    if (!downloadValid) {
      rmSync(downloadPath, { force: true });
      throw new Error(
        `Checksum mismatch for ${distFile} (expected ${expected}); check SHASUMS256.txt`,
      );
    }
  }

  if (platform !== "win32") {
    extractNodeBinary(
      downloadPath,
      binaryPath,
      nodeArchiveRoot(version, platform, arch),
    );
  }
  verifyNodeBinary(binaryPath, version);
  return binaryPath;
}

function stageNode(source, version, platform) {
  const destination = join(STAGING, "runtime", "node", binaryName(platform));
  mkdirSync(dirname(destination), { recursive: true });
  copyFileSync(source, destination);
  if (platform !== "win32") {
    chmodSync(destination, 0o755);
  }
  verifyNodeBinary(destination, version);
  return destination;
}

function validateWorkerRuntime(nodeBinary, workerRoot) {
  const manifest = join(workerRoot, "package.json");
  const probe = `
    const { createRequire } = require("node:module");
    const load = createRequire(${JSON.stringify(manifest)});
    for (const name of ${JSON.stringify(WORKER_MODULES)}) load(name);
    process.stdout.write(load("@vscode/ripgrep-universal").rgPath);
  `;
  const result = spawnSync(nodeBinary, ["-e", probe], { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(
      `The staged VS Code worker does not load under the bundled Node.js:\n${(result.stderr || result.stdout || result.error?.message || "").trim()}`,
    );
  }
  const rgPath = result.stdout.trim().split(/\r?\n/).at(-1);
  if (!rgPath) {
    throw new Error("The staged VS Code worker reported no ripgrep path");
  }
  const rg = spawnSync(rgPath, ["--version"], {
    encoding: "utf8",
    timeout: 5000,
  });
  if (rg.status !== 0) {
    throw new Error(
      `The staged ripgrep at ${rgPath} does not run for the bundled Node.js: ${(rg.stderr || rg.stdout || rg.error?.message || "").trim()}`,
    );
  }
}

function validateArtifact(platform) {
  const required = [
    "package.json",
    "product.json",
    join("server", "server.mjs"),
    join("server", "relay.js"),
    join("server", "pipe.js"),
    join("server", "gallery.js"),
    join("scripts", "facade-package.js"),
    join("extensions", "ttyx-language-facade", "package.json"),
    join("extensions", "ttyx-language-facade", "out", "extension.js"),
    join(
      "node_modules",
      "@rustty",
      "vscode-server-worker",
      "out",
      "server-main.js",
    ),
    join("runtime", "node", binaryName(platform)),
  ];
  for (const relative of required) {
    requireFile(join(STAGING, relative), `Staged artifact ${relative}`);
  }
}

// Symlinks Tauri cannot bundle: a linked directory is skipped, a broken link
// fails the build script.
function unbundleableLinks(root) {
  const found = [];
  const pending = [root];
  while (pending.length > 0) {
    const directory = pending.pop();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isSymbolicLink()) {
        const target = statSync(path, { throwIfNoEntry: false });
        if (!target) {
          found.push(`${path} (broken)`);
        } else if (target.isDirectory()) {
          found.push(`${path} (directory)`);
        }
      } else if (entry.isDirectory()) {
        pending.push(path);
      }
    }
  }
  return found;
}

function replaceTarget() {
  mkdirSync(TARGET, { recursive: true });
  for (const entry of readdirSync(TARGET)) {
    if (entry !== PLACEHOLDER) {
      rmSync(join(TARGET, entry), { recursive: true, force: true });
    }
  }
  for (const entry of readdirSync(STAGING)) {
    renameSync(join(STAGING, entry), join(TARGET, entry));
  }
}

// The directory has to exist even when nothing is staged, because a missing
// resource path fails the Tauri build script.
function ensureTargetExists() {
  mkdirSync(TARGET, { recursive: true });
  const placeholder = join(TARGET, PLACEHOLDER);
  if (!existsSync(placeholder)) {
    writeFileSync(placeholder, "");
  }
}

async function stage() {
  ensureTargetExists();
  rmSync(STAGING, { recursive: true, force: true });
  mkdirSync(STAGING, { recursive: true });
  try {
    const target = resolveTarget();
    const [platform] = target.split("-");
    const nodeVersion = workerNodeVersion(target);
    build();
    deploy(nodeVersion);
    const worker = selectWorker(STAGING, target);
    removeWorkerCliShims(STAGING);
    copyBuildOutput();
    const version = expectedNodeVersion(worker.manifest);
    const node = await ensureNodeBinary(version, target);
    const stagedNode = stageNode(node, version, platform);
    validateWorkerRuntime(stagedNode, worker.root);
    validateArtifact(platform);

    const links = unbundleableLinks(STAGING);
    if (links.length > 0) {
      throw new Error(`Tauri cannot bundle these links:\n${links.join("\n")}`);
    }

    replaceTarget();
    console.log(
      `Staged the VS Code backend artifact for ${target} in ${TARGET}`,
    );
  } finally {
    rmSync(STAGING, { recursive: true, force: true });
    ensureTargetExists();
  }
}

stage().catch((error) => {
  console.error(error.message ?? error);
  process.exitCode = 1;
});
