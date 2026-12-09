import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

/**
 * A private ttyd server for the LSP end-to-end spec (change
 * add-lsp-editor-integration, task 8.1). The shared webServer on :9210 runs
 * WITHOUT `--lsp-config` (every other spec exercises the unconfigured
 * behavior), so this spec boots its own server on a dedicated port with:
 *
 *   - a throwaway `--file-root` holding a marked Rust project (Cargo.toml at
 *     the root, src/main.rs with one deliberate error);
 *   - a test `--lsp-config` document whose single preset (`stub`) runs the
 *     deterministic Node language server in `fixtures/lsp-stub.mjs`.
 *
 * The preset is detected through the server's own PATH (`node` must be on
 * it), which also proves the catalog/detection path end to end. When `node`
 * is absent the helper reports `detected: null` and the spec skips.
 *
 * The server is killed — and the workspace removed — in `stop()`; the stub
 * child is killed there too if a failed assertion left it behind.
 */

const APP_DIR = path.resolve(import.meta.dirname, "..");
const REPO_ROOT = path.resolve(APP_DIR, "..", "..");
export const TTYD_BIN = path.join(REPO_ROOT, "target", "debug", "rustty");
export const DIST_DIR = path.join(APP_DIR, "dist");
export const LSP_STUB_SCRIPT = path.resolve(
  import.meta.dirname,
  "fixtures",
  "lsp-stub.mjs",
);

export interface LspTtydHandle {
  port: number;
  /** The page origin this server answers, e.g. `http://localhost:9333`. */
  origin: string;
  /** The throwaway workspace (also the --file-root); removed on stop. */
  workspace: string;
  /** Where the stub child writes its pid. */
  pidFile: string;
  /** The catalog entry's detection result (`null` = `node` not on PATH). */
  detected: string | null;
  stop(): Promise<void>;
}

/** Picks a currently-free loopback port (the spec owns its server, not the shared one). */
export async function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address === null || typeof address === "string") {
        probe.close();
        reject(new Error("could not resolve a free port"));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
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

/** Best-effort liveness probe for a pid the stub recorded. */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Read the stub child's pid, or null while it has not started. */
export function readStubPid(pidFile: string): number | null {
  try {
    const pid = Number(readFileSync(pidFile, "utf-8").trim());
    return Number.isFinite(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

interface LspServerEntry {
  id: string;
  detected: string | null;
}

async function catalogDetected(
  port: number,
  preset: string,
): Promise<string | null> {
  const response = await fetch(`http://127.0.0.1:${port}/api/lsp/servers`);
  if (!response.ok) return null;
  const body = (await response.json()) as { servers?: LspServerEntry[] };
  return body.servers?.find((entry) => entry.id === preset)?.detected ?? null;
}

/**
 * Boots `target/debug/rustty` on `port` serving the app's `dist/` with a test
 * LSP registry whose preset claims `.rs` files.
 */
export async function startLspTtyd(
  options: {
    /** Fixed port when the caller needs one; otherwise a free port is picked. */
    port?: number;
  } = {},
): Promise<LspTtydHandle> {
  const port = options.port ?? (await findFreePort());
  if (await isUp(port)) {
    throw new Error(
      `Port ${port} already answers — a stale ttyd from a previous run is holding it.`,
    );
  }

  const workspace = mkdtempSync(path.join(tmpdir(), "ttyd-e2e-lsp-"));
  writeFileSync(
    path.join(workspace, "Cargo.toml"),
    '[package]\nname = "lsp-e2e-fixture"\nversion = "0.1.0"\nedition = "2021"\n',
    "utf-8",
  );
  mkdirSync(path.join(workspace, "src"));
  writeFileSync(
    path.join(workspace, "src", "main.rs"),
    "fn main() {\n    let value: i32 = missing_symbol;\n}\n",
    "utf-8",
  );
  // The cross-file definition target: `target_fn` starts at line 1, column 8
  // (1-based), where the stub's foreign location points.
  writeFileSync(
    path.join(workspace, "src", "target.rs"),
    "pub fn target_fn() {}\n",
    "utf-8",
  );
  // Import-path link fixtures (add-lsp-import-path-links): a TypeScript
  // importer whose first specifier resolves into src/target.ts and whose
  // second specifier has no target.
  writeFileSync(
    path.join(workspace, "src", "importer.ts"),
    'import { target_fn } from "./target";\nimport "./missing";\n',
    "utf-8",
  );
  // `target_fn` starts at line 1, column 17 (1-based) in this file.
  writeFileSync(
    path.join(workspace, "src", "target.ts"),
    "export function target_fn() {}\n",
    "utf-8",
  );

  const pidFile = path.join(tmpdir(), `ttyd-e2e-lsp-stub-${port}.pid`);
  rmSync(pidFile, { force: true });
  const configPath = path.join(tmpdir(), `ttyd-e2e-lsp-config-${port}.json`);
  writeFileSync(
    configPath,
    JSON.stringify(
      {
        lsp: {
          stub: {
            name: "Stub LSP",
            cmd: "node",
            args: [LSP_STUB_SCRIPT, pidFile],
            env: { LSP_STUB_MODE: "e2e" },
            languages: { rs: "rust", ts: "typescript" },
            root_markers: ["Cargo.toml"],
            initialization_options: { stub: true },
            install: {
              command: "npm install -g stub-language-server",
              docs_url: "https://example.test/stub-language-server",
            },
          },
        },
      },
      null,
      2,
    ),
    "utf-8",
  );

  const args = [
    "-w",
    workspace,
    "--file-root",
    workspace,
    "-p",
    String(port),
    "--lsp-config",
    configPath,
    "-I",
    path.join(DIST_DIR, "index.html"),
    "-D",
    DIST_DIR,
    "-W",
    "--",
    "zsh",
  ];

  if (!existsSync(TTYD_BIN)) {
    rmSync(workspace, { recursive: true, force: true });
    throw new Error(
      `${TTYD_BIN} is missing — run "cargo build --bin rustty" before the e2e suite.`,
    );
  }

  const child = spawn(TTYD_BIN, args, { stdio: ["ignore", "ignore", "pipe"] });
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

  const detected = await catalogDetected(port, "stub");

  return {
    port,
    origin: `http://localhost:${port}`,
    workspace,
    pidFile,
    detected,
    async stop() {
      const pid = readStubPid(pidFile);
      if (pid !== null) {
        try {
          process.kill(pid, "SIGKILL");
        } catch {
          // the bridge already reaped it — the normal path
        }
      }
      if (earlyExit === null) {
        child.kill("SIGTERM");
        await Promise.race([
          exited,
          new Promise<void>((resolve) => setTimeout(resolve, 5_000)),
        ]);
        if (earlyExit === null) {
          child.kill("SIGKILL");
          await exited;
        }
      }
      rmSync(pidFile, { force: true });
      rmSync(configPath, { force: true });
      rmSync(workspace, { recursive: true, force: true });
    },
  };
}
