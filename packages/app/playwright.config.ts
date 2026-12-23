import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import pathLib from "node:path";
import { defineConfig } from "@playwright/test";

const cwd = import.meta.dirname;
const root = pathLib.join(cwd, "../..");
const bin = pathLib.join(root, "bin/ttyx");

function readSrcFingerprint(srcDir: string): Record<string, string> {
  if (!fs.existsSync(srcDir)) return {};
  const fingerprint: Record<string, string> = {};
  const visit = (dir: string) => {
    const entries = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const absolute = pathLib.join(dir, entry.name);
      if (entry.isDirectory()) {
        visit(absolute);
      } else if (entry.isFile()) {
        const relative = pathLib
          .relative(srcDir, absolute)
          .split(pathLib.sep)
          .join("/");
        fingerprint[relative] = createHash("sha256")
          .update(fs.readFileSync(absolute))
          .digest("hex");
      }
    }
  };
  visit(srcDir);
  return fingerprint;
}

// Fixture projects under e2e/fixtures are standalone npm packages, not part of
// the pnpm workspace, so nothing else installs their dependencies. The specs
// run them directly with `node`, so the install (and build, when the fixture
// defines one) has to happen before any test (and before the webServer) starts.
function prepareFixtures() {
  const fixturesDir = pathLib.join(cwd, "e2e/fixtures");
  if (!fs.existsSync(fixturesDir)) return;
  for (const entry of fs.readdirSync(fixturesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = pathLib.join(fixturesDir, entry.name);
    const srcDir = pathLib.join(dir, "src");
    const manifest = pathLib.join(dir, "package.json");
    if (!fs.existsSync(manifest)) continue;
    const { scripts } = JSON.parse(fs.readFileSync(manifest, "utf8")) as {
      scripts?: Record<string, string>;
    };
    const lock = pathLib.join(dir, "package-lock.json");
    const installed = pathLib.join(dir, "node_modules/.package-lock.json");
    const upToDate =
      fs.existsSync(installed) &&
      (!fs.existsSync(lock) ||
        fs.statSync(installed).mtimeMs >= fs.statSync(lock).mtimeMs);
    if (!upToDate) {
      execFileSync("npm", ["install", "--no-audit", "--no-fund"], {
        cwd: dir,
        env: process.env,
        stdio: "inherit",
      });
    }
    const buildState = pathLib.join(
      dir,
      "node_modules/.rustty-build-state.json",
    );
    const srcFingerprint = readSrcFingerprint(srcDir);
    let lastBuild:
      | { builtAt: string; srcFingerprint: Record<string, string> }
      | undefined;
    if (fs.existsSync(buildState)) {
      try {
        lastBuild = JSON.parse(fs.readFileSync(buildState, "utf8"));
      } catch {
        lastBuild = undefined;
      }
    }
    const srcChanged =
      !lastBuild ||
      JSON.stringify(srcFingerprint) !==
        JSON.stringify(lastBuild.srcFingerprint);
    if (scripts?.build && srcChanged) {
      execFileSync("npm", ["run", "build"], {
        cwd: dir,
        env: process.env,
        stdio: "inherit",
      });
      fs.writeFileSync(
        buildState,
        JSON.stringify(
          {
            builtAt: new Date().toISOString(),
            srcFingerprint,
          },
          null,
          2,
        ),
      );
    }
  }
}
prepareFixtures();

const port = "7861";
const endpoint = `http://localhost:${port}`;

// Playwright's webServer readiness probe goes through playwright-core's
// getProxyForUrl(), which honours the http_proxy/https_proxy/all_proxy env
// vars and only skips them for hosts listed in no_proxy. On a box with a
// proxy configured (http_proxy=host.docker.internal:7890 here) and no
// no_proxy, the probe for http://localhost:7861 is sent to the proxy instead
// of the local server; the proxy cannot reach the WSL-local port and answers
// 502, so isURLAvailable() never sees 2xx/3xx and the run dies with
// "Timed out waiting Nms from config.webServer".
//
// Bypass the proxy for loopback hosts. This must happen in the runner
// process (the probe runs here), which is why it lives at config load time;
// webServer.env below only reaches the spawned server.
const loopbackNoProxy = "localhost,127.0.0.1";
const existingNoProxy = process.env.no_proxy || process.env.NO_PROXY || "";
const noProxy = existingNoProxy
  ? `${existingNoProxy},${loopbackNoProxy}`
  : loopbackNoProxy;
process.env.no_proxy = noProxy;
process.env.NO_PROXY = noProxy;

export default defineConfig({
  testDir: "./e2e",
  // 5s was tuned on a quiet box; session-spawn flows need headroom under
  // normal machine load. Per-spec overrides (session.spec, file-explorer)
  // still set their own budgets.
  timeout: 10000,
  expect: { timeout: 10000 },
  fullyParallel: false,
  retries: 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: endpoint,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" },
    },
  ],
  webServer: {
    // Booting the rustty binary (230MB, plus the theme catalog load) takes
    // ~0.6s warm and longer under load, and the budget also has to cover the
    // shell spawn and the first successful probe. 1s left the webServer one
    // slow boot away from failing the whole run.
    timeout: 30000,
    // The server runs from packages/app so the terminal shell starts beside
    // the e2e fixtures, which means bin/ttyx does not see the repo root's
    // config.json. Pass that file's equivalent here, with absolute paths.
    command: [
      bin,
      "serve",
      `--port=${port}`,
      `--themes-dir=${pathLib.join(root, "build-in/catalog")}`,
      `--static-dir=${pathLib.join(cwd, "dist")}`,
      "--writable",
      `--file-root=${root}`,
      `-w=${cwd}`,
    ].join(" "),
    url: endpoint,
    cwd,
    reuseExistingServer: !process.env.CI,
    env: {
      log_level: "debug",
      log_output: "file",
      log_file: "/tmp/ttyd.log",
      no_proxy: noProxy,
      NO_PROXY: noProxy,
    },
  },
});
