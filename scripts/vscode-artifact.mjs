#!/usr/bin/env node
// Stages the self-contained VS Code backend the desktop shell bundles.
//
// `packages/vscode` cannot be bundled directly: pnpm links its dependencies
// with directory symlinks, and Tauri drops symlinked directories while copying
// resources, so the packaged runtime would resolve no dependency at all. A
// hoisted production deploy keeps only file symlinks (`.bin` entries), which
// Tauri copies by content.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const TARGET = join(ROOT, "vscode-artifact");
const STAGING = join(ROOT, "vscode-artifact.staging");
const PLACEHOLDER = ".gitkeep";

function deploy() {
  const result = spawnSync(
    "pnpm",
    [
      "--filter",
      "@ttyx/vscode",
      "deploy",
      "--prod",
      "--legacy",
      "--config.node-linker=hoisted",
      STAGING,
    ],
    { cwd: ROOT, stdio: "inherit" },
  );
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`pnpm deploy exited with ${result.status}`);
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

ensureTargetExists();
rmSync(STAGING, { recursive: true, force: true });
mkdirSync(STAGING, { recursive: true });

try {
  deploy();

  const launcher = join(STAGING, "server", "server.mjs");
  if (!statSync(launcher, { throwIfNoEntry: false })?.isFile()) {
    throw new Error(`${launcher} is missing from the deployed package`);
  }

  const links = unbundleableLinks(STAGING);
  if (links.length > 0) {
    throw new Error(`Tauri cannot bundle these links:\n${links.join("\n")}`);
  }

  replaceTarget();
  console.log(`Staged the VS Code backend artifact in ${TARGET}`);
} catch (error) {
  console.error(error.message ?? error);
  process.exitCode = 1;
} finally {
  rmSync(STAGING, { recursive: true, force: true });
  ensureTargetExists();
}
