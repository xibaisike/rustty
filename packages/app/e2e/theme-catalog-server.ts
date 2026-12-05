import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import type { Page } from "@playwright/test";

/**
 * A private ttyd server for the theme-catalog e2e specs (change
 * register-builtin-theme-catalog, tasks 7.1/7.2). The shared webServer on
 * :9210 intentionally runs WITHOUT --themes-dir (every pre-existing spec
 * exercises the kit-sprite fallback), so the catalog specs boot their own
 * server per spec file on a dedicated port, with a throwaway workspace that
 * carries known file/folder fixtures for the glyph assertions.
 *
 * Lifecycle: `startTtyd` waits for the HTTP port (and, when a catalog is
 * requested, for the discovery route to answer 200); `stop` SIGTERMs the
 * child, escalates to SIGKILL, and removes the workspace. A same-port
 * restart pair (`stop` + `waitForPortFree` + `startTtyd`) drives the
 * degrade/recover flow of appearance-degraded.spec.ts.
 */

const APP_DIR = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_DIR, "..", "..");
const TTYD_BIN = path.join(REPO_ROOT, "target", "debug", "rustty");
const CATALOG_DIR = path.join(REPO_ROOT, "build-in", "catalog");
const DIST_DIR = path.join(APP_DIR, "dist");

export interface TtydHandle {
  port: number;
  /** The page origin this server answers, e.g. `http://localhost:9331`. */
  origin: string;
  /** The throwaway workspace (also the --file-root); removed on stop. */
  workspace: string;
  stop(): Promise<void>;
}

/** Any HTTP response means the server is up; only a refused connection is down. */
async function isUp(port: number): Promise<boolean> {
  try {
    await fetch(`http://127.0.0.1:${port}/`, {
      signal: AbortSignal.timeout(1000),
    });
    return true;
  } catch {
    return false;
  }
}

/** Polls until nothing answers on the port (a stopped server released it). */
export async function waitForPortFree(
  port: number,
  timeoutMs = 10_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await isUp(port))) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Port ${port} is still in use after ${timeoutMs}ms.`);
}

/**
 * Boots `target/debug/rustty` on `port` serving the app's `dist/`. With
 * `catalog: true` the generated catalog (`build-in/catalog`) is registered
 * via --themes-dir; with `catalog: false` the flag is omitted and the
 * appearance routes answer 503 (the default `catalog/` beside the executable
 * does not exist in this checkout).
 */
export async function startTtyd(options: {
  port: number;
  catalog: boolean;
}): Promise<TtydHandle> {
  const { port, catalog } = options;
  if (await isUp(port)) {
    throw new Error(
      `Port ${port} already answers — a stale ttyd from a previous run is holding it.`,
    );
  }

  const workspace = mkdtempSync(path.join(tmpdir(), "ttyd-e2e-appearance-"));
  // Glyph fixtures: `readme.md` resolves through each icon theme's fileNames
  // rule (symbols → readme, webstorm → markdown) and `src/` through the
  // folderNames rule — both stable regardless of the languageIds fold.
  writeFileSync(path.join(workspace, "readme.md"), "# e2e fixture\n", "utf-8");
  mkdirSync(path.join(workspace, "src"));
  writeFileSync(path.join(workspace, "src", "notes.txt"), "fixture\n", "utf-8");

  const args = [
    "-w",
    workspace,
    "--file-root",
    workspace,
    "-p",
    String(port),
    "-I",
    path.join(DIST_DIR, "index.html"),
    "-D",
    DIST_DIR,
    "-W",
  ];
  if (catalog) args.push("--themes-dir", CATALOG_DIR);
  args.push("--", "zsh");

  const child = spawn(TTYD_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
  // Bounded stderr capture: quoted in startup failures to make a bad flag or
  // port collision diagnosable from the test output alone.
  let stderr = "";
  child.stderr.on("data", (chunk) => {
    stderr += String(chunk);
    if (stderr.length > 64 * 1024) stderr = stderr.slice(-64 * 1024);
  });
  let earlyExit: number | null = null;
  const exited = new Promise<void>((resolve) => {
    child.once("exit", (code) => {
      earlyExit = code ?? -1;
      resolve();
    });
  });
  // Never leave the server behind when the worker process dies mid-run.
  process.on("exit", () => {
    try {
      child.kill("SIGKILL");
    } catch {
      // already gone
    }
  });

  const deadline = Date.now() + 15_000;
  for (;;) {
    if (earlyExit !== null) {
      rmSync(workspace, { recursive: true, force: true });
      throw new Error(
        `ttyd exited during startup (code ${earlyExit}):\n${stderr}`,
      );
    }
    if (await isUp(port)) break;
    if (Date.now() > deadline) {
      child.kill("SIGKILL");
      rmSync(workspace, { recursive: true, force: true });
      throw new Error(`ttyd did not open port ${port} within 15s:\n${stderr}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  if (catalog) {
    // Fail fast when the catalog directory is wrong: the app would boot into
    // the degraded state and every catalog assertion would misreport.
    const response = await fetch(
      `http://127.0.0.1:${port}/api/appearance/themes`,
    );
    if (!response.ok) {
      child.kill("SIGKILL");
      await exited;
      rmSync(workspace, { recursive: true, force: true });
      throw new Error(
        `ttyd is up on ${port} but the theme catalog answers ${response.status} (expected 200 with --themes-dir ${CATALOG_DIR}).`,
      );
    }
  }

  return {
    port,
    origin: `http://localhost:${port}`,
    workspace,
    async stop() {
      if (earlyExit === null) {
        child.kill("SIGTERM");
        const graceful = Promise.race([
          exited,
          new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
        ]);
        await graceful;
        if (earlyExit === null) {
          child.kill("SIGKILL");
          await exited;
        }
      }
      rmSync(workspace, { recursive: true, force: true });
    },
  };
}

/**
 * One inline custom property published on the root element
 * (AppearanceTokensDriver / TerminalThemeDriver), "" when unset — unset is
 * the signal that the default theme's kit blocks are authoritative.
 */
export function inlineToken(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) => document.documentElement.style.getPropertyValue(token).trim(),
    name,
  );
}

/** The computed custom property (inline override else the kit's blocks). */
export function computedToken(page: Page, name: string): Promise<string> {
  return page.evaluate(
    (token) =>
      getComputedStyle(document.documentElement).getPropertyValue(token).trim(),
    name,
  );
}
