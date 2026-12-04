import { defineConfig } from "@playwright/test";

const cwd = import.meta.dirname;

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
    baseURL: "http://localhost:9210",
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { browserName: "chromium" },
    },
  ],
  webServer: {
    timeout: 4000,
    // --file-root exposes the workspace file/git APIs the dual-sidebar e2e
    // specs exercise against the real backend (not mocked routes).
    // --engines-config registers the keyless "notebook-e2e" replay engine
    // (e2e/fixtures/) for the agent-notebook specs; --agent-log-dir keeps
    // run logs out of the user's data dir. Both are inert for the other
    // specs. NOTE: rebuild the server (cargo build --bin rustty) before e2e —
    // the agent routes and mkdir=1 live in the Rust binary.
    // The engines document is a COPY: the Settings → Agents spec saves through
    // the real route, and rewriting the checked-in fixture would leak that edit
    // into later runs.
    command: `cp -f ./e2e/fixtures/notebook-engines.json /tmp/ttyd-e2e-engines.json && ../../target/debug/rustty -w ${cwd} --file-root ${cwd} -p 9210 --engines-config /tmp/ttyd-e2e-engines.json --agent-log-dir /tmp/ttyd-e2e-agent-runs -I ./dist/index.html -D ./dist -W -- zsh`,
    url: "http://localhost:9210",
    reuseExistingServer: !process.env.CI,
    env: {
      log_level: "debug",
      log_output: "file",
      log_file: "/tmp/ttyd.log",
    },
  },
});
