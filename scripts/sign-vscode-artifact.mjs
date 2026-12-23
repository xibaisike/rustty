#!/usr/bin/env node
// Pre-signs the Mach-O files inside the staged VS Code artifact before Tauri
// copies them into the app bundle. Tauri signs the app binary and nested code
// bundles, but not arbitrary Mach-O helpers under Contents/Resources, and
// notarization rejects unsigned or unsigned-entitled executables there.
import { spawnSync } from "node:child_process";
import { closeSync, lstatSync, openSync, readdirSync, readSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ARTIFACT = join(ROOT, "vscode-artifact");
const ENTITLEMENTS = join(ROOT, "tauri", "entitlements.plist");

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

function findMachOFiles(directory, found = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      findMachOFiles(path, found);
    } else if (entry.isFile() && isMachO(path)) {
      found.push(path);
    }
  }
  return found;
}

function run(args) {
  const result = spawnSync("codesign", args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`codesign exited with status ${result.status}`);
  }
}

const identity = process.env.APPLE_SIGNING_IDENTITY;
if (process.platform !== "darwin" || !identity) {
  process.exit(0);
}

if (!lstatSync(ARTIFACT, { throwIfNoEntry: false })?.isDirectory()) {
  throw new Error(`The staged VS Code artifact is missing at ${ARTIFACT}`);
}
if (!lstatSync(ENTITLEMENTS, { throwIfNoEntry: false })?.isFile()) {
  throw new Error(`The macOS entitlements file is missing at ${ENTITLEMENTS}`);
}

const nodeBinary = join(ARTIFACT, "runtime", "node", "node");
const isReleaseIdentity = identity !== "-";
const files = findMachOFiles(ARTIFACT);
for (const file of files) {
  const args = ["--force"];
  if (isReleaseIdentity) {
    args.push("--options", "runtime", "--timestamp");
  }
  if (file === nodeBinary) {
    args.push("--entitlements", ENTITLEMENTS);
  }
  args.push("--sign", identity, file);
  console.log(`codesign ${relative(ROOT, file)}`);
  run(args);
}
