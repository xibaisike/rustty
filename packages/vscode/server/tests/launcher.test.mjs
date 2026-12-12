import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { request } from "node:http";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { launch, parseArguments } from "../server.mjs";

const launcherUrl = new URL("../server.mjs", import.meta.url).href;
const launcherPath = fileURLToPath(launcherUrl);
const directories = [
  "--user-data-dir",
  "/tmp/data",
  "--extensions-dir",
  "/tmp/extensions",
];
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
};

class FakeProcess extends EventEmitter {
  output = "";
  errors = "";
  exitCode = undefined;
  env = {};
  stdout = {
    write: (text) => {
      this.output += text;
    },
  };
  stderr = {
    write: (text) => {
      this.errors += text;
    },
  };
}

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-launcher-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const data = join(root, "data");
  const extensions = join(root, "extensions");
  const args = ["--user-data-dir", data, "--extensions-dir", extensions];
  return { root, data, extensions, args };
}

async function start(t, { create, load, shutdownTimeoutMs = 100 } = {}) {
  const files = await fixture(t);
  const host = new FakeProcess();
  const calls = {
    requests: [],
    upgrades: [],
    errors: [],
    disposed: 0,
    loaded: 0,
  };
  const runtime = {
    handleRequest(req, res) {
      calls.requests.push(req);
      res.writeHead(201, { "Content-Type": "text/plain" });
      res.end(`runtime:${req.url}`);
    },
    handleUpgrade(req, socket, head) {
      calls.upgrades.push({ req, socket, head });
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
      );
    },
    handleServerError(error) {
      calls.errors.push(error);
    },
    dispose() {
      calls.disposed++;
    },
  };
  const server = await launch(
    [
      "--bind-addr",
      "127.0.0.1:0",
      ...files.args,
      "--disable-telemetry",
      "--disable-update-check",
    ],
    {
      process: host,
      shutdownTimeoutMs,
      loadRuntime:
        load ??
        (async () => ({
          async loadCodeWithNls() {
            calls.loaded++;
            return {
              createServer(address, args) {
                calls.address = address;
                calls.args = args;
                return create ? create(runtime, address, args) : runtime;
              },
              spawnCli() {
                assert.fail("server must not invoke CLI");
              },
            };
          },
        })),
    },
  );
  t.after(() => server.stop());
  return { ...files, host, calls, runtime, ...server };
}

function get(server, path = "/healthz") {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port: server.address().port, path, agent: false },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
        });
        res.on("end", () =>
          resolve({ status: res.statusCode, headers: res.headers, body }),
        );
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    req.end();
  });
}

async function upgrade(t, server, payload = "") {
  const socket = connect({ host: "127.0.0.1", port: server.address().port });
  t.after(() => socket.destroy());
  await once(socket, "connect");
  const response = once(socket, "data");
  socket.write(
    `GET /socket?token=test HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGVzdA==\r\n\r\n${payload}`,
  );
  return { socket, response: (await response)[0].toString() };
}

function child(source, args = []) {
  return new Promise((resolve, reject) => {
    const childProcess = spawn(
      process.execPath,
      ["--input-type=module", "--eval", source, ...args],
      {
        cwd: tmpdir(),
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    let stderr = "";
    childProcess.stdout.on("data", (text) => {
      stdout += text;
    });
    childProcess.stderr.on("data", (text) => {
      stderr += text;
    });
    const timer = setTimeout(() => {
      childProcess.kill("SIGKILL");
      reject(new Error("fixture process exceeded test deadline"));
    }, 5000);
    childProcess.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    childProcess.on("close", (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

test("strict argument parsing accepts the documented server, install and list contracts", () => {
  const server = parseArguments([
    "--bind-addr",
    "127.0.0.1:65535",
    ...directories,
    "--disable-telemetry",
    "--disable-update-check",
  ]);
  assert.equal(server.mode, "server");
  assert.equal(server.host, "127.0.0.1");
  assert.equal(server.port, 65535);
  assert.equal(
    parseArguments(["--bind-addr", "[::1]:0", ...directories]).host,
    "::1",
  );
  const install = parseArguments([
    "--install-extension",
    "/tmp/one.vsix",
    "--install-extension",
    "/tmp/TWO.VSIX",
    "--force",
    ...directories,
  ]);
  assert.equal(install.mode, "cli");
  assert.deepEqual(install.options["install-extension"], [
    "/tmp/one.vsix",
    "/tmp/TWO.VSIX",
  ]);
  const list = parseArguments([
    "--list-extensions",
    "--show-versions",
    ...directories,
  ]);
  assert.equal(list.mode, "cli");
  assert.equal(list.options["show-versions"], true);
  assert.equal(parseArguments(["--bind-addr", "127.0.0.1:0"]).mode, "server");
  assert.equal(parseArguments(["--list-extensions"]).mode, "cli");
  assert.deepEqual(parseArguments(["--help"]), { mode: "help" });
});

test("omitted directories default beneath $HOME/.local/share/rustty", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "ttyx-launcher-home-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const previous = process.env.HOME;
  process.env.HOME = home;
  try {
    const host = new FakeProcess();
    let passed;
    const result = await launch(["--list-extensions", "--show-versions"], {
      process: host,
      loadRuntime: async () => ({
        async loadCodeWithNls() {
          return {
            async spawnCli(args) {
              passed = args;
              return 0;
            },
            createServer() {
              assert.fail("list mode must not create a server");
            },
          };
        },
      }),
    });
    assert.equal(result.mode, "cli");
    assert.equal(result.exitCode, 0);
    assert.equal(
      passed["user-data-dir"],
      await realpath(join(home, ".local", "share", "rustty", "data")),
    );
    assert.equal(
      passed["extensions-dir"],
      await realpath(join(home, ".local", "share", "rustty", "extensions")),
    );
    assert.deepEqual(await readdir(passed["builtin-extensions-dir"]), []);
  } finally {
    if (previous === undefined) delete process.env.HOME;
    else process.env.HOME = previous;
  }
});

test("strict argument parsing rejects missing values, unsupported flags and invalid mode boundaries", () => {
  for (const argv of [
    [],
    [...directories],
    [...directories, "--bind-addr"],
    [...directories, "--bind-addr", "--disable-telemetry"],
    [...directories, "--bind-addr", ""],
    ["--list-extensions", "--user-data-dir", "--extensions-dir", "/tmp/exts"],
    ["--list-extensions", "--extensions-dir", "--user-data-dir", "/tmp/data"],
    [...directories, "--install-extension"],
    [...directories, "--install-extension", "--force"],
    [...directories, "--install-extension", "/tmp/archive.zip"],
    [...directories, "--list-extensions", "--force"],
    [...directories, "--install-extension", "/tmp/a.vsix", "--show-versions"],
    [...directories, "--install-extension", "/tmp/a.vsix", "--list-extensions"],
    [...directories, "--list-extensions", "--bind-addr", "127.0.0.1:1234"],
    [...directories, "--bind-addr", "127.0.0.1:1234", "--show-versions"],
    [
      ...directories,
      "--bind-addr",
      "127.0.0.1:1234",
      "--disable-workspace-trust",
    ],
    [...directories, "--list-extensions", "--connection-token", "token"],
    [...directories, "--list-extensions", "--list-extensions"],
    [...directories, "--list-extensions", "--user-data-dir", "/tmp/other"],
    [...directories, "--list-extensions=true"],
    [...directories, "--list-extensions", "positional"],
    [...directories, "--list-extensions", "--"],
    [...directories, "--list-extensions", "--help"],
    ["--help", "--unknown"],
    ["-h"],
  ])
    assert.throws(() => parseArguments(argv), Error, JSON.stringify(argv));
});

test("strict parsing never permits a non-loopback listener or an invalid port", () => {
  for (const address of [
    "0.0.0.0:1234",
    "192.168.1.1:1234",
    "localhost:1234",
    "[::]:1234",
    "[::ffff:127.0.0.1]:1234",
    "127.0.0.1",
    "127.0.0.1:",
    "127.0.0.1:-1",
    "127.0.0.1:65536",
    "127.0.0.1:999999",
    "127.0.0.1:1.5",
    "127.0.0.1:1junk",
  ]) {
    assert.throws(
      () => parseArguments(["--bind-addr", address, ...directories]),
      /--bind-addr/,
    );
  }
});

test("--lsp-bind-addr accepts loopback forms only and never in CLI mode", () => {
  assert.deepEqual(
    parseArguments([
      "--bind-addr",
      "127.0.0.1:0",
      "--lsp-bind-addr",
      "[::1]:1234",
      ...directories,
    ]).relay,
    { host: "::1", port: 1234 },
  );
  assert.deepEqual(
    parseArguments([
      "--bind-addr",
      "127.0.0.1:0",
      "--lsp-bind-addr",
      "127.0.0.1:65535",
      ...directories,
    ]).relay,
    { host: "127.0.0.1", port: 65535 },
  );
  assert.equal(
    parseArguments(["--bind-addr", "127.0.0.1:0", ...directories]).relay,
    null,
  );
  for (const address of [
    "0.0.0.0:1234",
    "192.168.1.1:1234",
    "localhost:1234",
    "[::]:1234",
    "[::ffff:127.0.0.1]:1234",
    "127.0.0.1",
    "127.0.0.1:",
    "127.0.0.1:-1",
    "127.0.0.1:65536",
    "127.0.0.1:999999",
    "127.0.0.1:1.5",
    "127.0.0.1:1junk",
  ]) {
    assert.throws(
      () =>
        parseArguments([
          "--bind-addr",
          "127.0.0.1:0",
          "--lsp-bind-addr",
          address,
          ...directories,
        ]),
      /--lsp-bind-addr/,
    );
  }
  for (const argv of [
    [...directories, "--bind-addr", "127.0.0.1:0", "--lsp-bind-addr"],
    [
      ...directories,
      "--bind-addr",
      "127.0.0.1:0",
      "--lsp-bind-addr",
      "127.0.0.1:0",
      "--lsp-bind-addr",
      "127.0.0.1:1",
    ],
    [...directories, "--list-extensions", "--lsp-bind-addr", "127.0.0.1:1234"],
    [
      ...directories,
      "--install-extension",
      "/tmp/a.vsix",
      "--lsp-bind-addr",
      "127.0.0.1:1234",
    ],
  ]) {
    assert.throws(() => parseArguments(argv), /--lsp-bind-addr/);
  }
});

test("the relay starts only with --lsp-bind-addr, exports its address and stops with the server", async (t) => {
  const files = await fixture(t);
  const host = new FakeProcess();
  const runtime = {
    handleRequest(_req, res) {
      res.writeHead(204);
      res.end();
    },
    handleUpgrade(_req, socket) {
      socket.destroy();
    },
    handleServerError() {},
    dispose() {},
  };
  const loadRuntime = async () => ({
    async loadCodeWithNls() {
      return {
        createServer: () => runtime,
        spawnCli: () => assert.fail("server must not invoke CLI"),
      };
    },
  });
  const argv = (extra = []) => [
    "--bind-addr",
    "127.0.0.1:0",
    ...extra,
    ...files.args,
    "--disable-telemetry",
    "--disable-update-check",
  ];
  const reach = (port) =>
    new Promise((resolve, reject) => {
      const socket = connect({ host: "127.0.0.1", port }, () => {
        socket.destroy();
        resolve();
      });
      socket.on("error", reject);
    });

  const without = await launch(argv(), {
    process: host,
    loadRuntime,
    shutdownTimeoutMs: 100,
  });
  t.after(() => without.stop());
  await without.ready;
  assert.equal(without.relay, null);
  assert.equal(host.env.TTYX_LSP_FACADE, undefined);

  const running = await launch(argv(["--lsp-bind-addr", "127.0.0.1:0"]), {
    process: host,
    loadRuntime,
    shutdownTimeoutMs: 100,
  });
  t.after(() => running.stop());
  await running.ready;
  assert.match(running.relay.address, /^127\.0\.0\.1:\d+$/);
  assert.equal(host.env.TTYX_LSP_FACADE, running.relay.address);
  const { port } = running.relay;
  await reach(port);

  assert.equal(await running.stop(), 0);
  assert.equal(running.relay, null);
  assert.equal(host.env.TTYX_LSP_FACADE, undefined);
  await assert.rejects(reach(port));
});

test("help and invalid arguments never load the copied runtime", async () => {
  const host = new FakeProcess();
  const loadRuntime = () => assert.fail("must not load runtime");
  const result = await launch(["--help"], { process: host, loadRuntime });
  assert.equal(result.mode, "help");
  for (const text of [
    "--bind-addr",
    "--install-extension",
    "--list-extensions",
    "--show-versions",
    "Node.js",
    "Workspace trust",
    "/healthz",
  ]) {
    assert.ok(host.output.includes(text), text);
  }
  await assert.rejects(
    launch(["--unknown"], { process: host, loadRuntime }),
    /Unknown argument/,
  );
});

test("server supplies canonical directories, license/token settings and a no-op hook without Hermes", async (t) => {
  const running = await start(t, {
    create(runtime, _address, args) {
      const service = new Proxy(
        {},
        {
          get() {
            assert.fail("no Hermes service access");
          },
        },
      );
      assert.equal(args.initShell(service), undefined);
      return runtime;
    },
  });
  await running.ready;
  assert.equal(running.calls.loaded, 1);
  assert.equal(running.calls.address.address, "127.0.0.1");
  assert.equal(running.calls.address.port, running.server.address().port);
  assert.equal(
    running.calls.args["user-data-dir"],
    await realpath(running.data),
  );
  assert.equal(
    running.calls.args["extensions-dir"],
    await realpath(running.extensions),
  );
  assert.equal(
    running.calls.args["builtin-extensions-dir"],
    join(await realpath(running.data), ".ttyx-empty-builtin-extensions"),
  );
  assert.deepEqual(
    await readdir(running.calls.args["builtin-extensions-dir"]),
    [],
  );
  assert.equal(running.calls.args["accept-server-license-terms"], true);
  assert.equal(running.calls.args["without-connection-token"], true);
  assert.equal(running.calls.args["disable-telemetry"], true);
  assert.equal(running.calls.args["disable-update-check"], true);
  assert.deepEqual(
    Object.keys(running.calls.args).sort(),
    [
      "_",
      "accept-server-license-terms",
      "builtin-extensions-dir",
      "disable-telemetry",
      "disable-update-check",
      "extensions-dir",
      "initShell",
      "user-data-dir",
      "without-connection-token",
    ].sort(),
  );
});

test("directory symlinks are canonicalized before passing them to the runtime", async (t) => {
  const files = await fixture(t);
  const actualData = join(files.root, "actual-data");
  const actualExtensions = join(files.root, "actual-extensions");
  await mkdir(actualData);
  await mkdir(actualExtensions);
  await symlink(actualData, files.data);
  await symlink(actualExtensions, files.extensions);
  let passed;
  await launch(["--list-extensions", ...files.args], {
    process: new FakeProcess(),
    loadRuntime: async () => ({
      loadCodeWithNls: async () => ({
        spawnCli(args) {
          passed = args;
        },
      }),
    }),
  });
  assert.equal(passed["user-data-dir"], await realpath(actualData));
  assert.equal(passed["extensions-dir"], await realpath(actualExtensions));
});

test("an existing nonempty or escaped built-in directory fails without loading runtime", async (t) => {
  const files = await fixture(t);
  const builtin = join(files.data, ".ttyx-empty-builtin-extensions");
  await mkdir(builtin, { recursive: true });
  await writeFile(join(builtin, "unexpected-extension"), "fixture");
  const options = { loadRuntime: () => assert.fail("must not load runtime") };
  await assert.rejects(
    launch(["--list-extensions", ...files.args], options),
    /must be empty/,
  );
  await rm(builtin, { recursive: true });
  const outside = join(files.root, "outside");
  await mkdir(outside);
  await symlink(outside, builtin);
  await assert.rejects(
    launch(["--list-extensions", ...files.args], options),
    /beneath user data/,
  );
});

test("health remains 503 and requests/upgrades are not forwarded until createServer completes", async (t) => {
  const gate = deferred();
  const entered = deferred();
  const running = await start(t, {
    create(runtime) {
      entered.resolve();
      return gate.promise.then(() => runtime);
    },
  });
  await entered.promise;
  assert.equal((await get(running.server)).status, 503);
  assert.equal(
    (await get(running.server, "/runtime-before-ready")).status,
    503,
  );
  assert.match(
    (await upgrade(t, running.server)).response,
    /503 Service Unavailable/,
  );
  assert.deepEqual(running.calls.requests, []);
  assert.deepEqual(running.calls.upgrades, []);
  gate.resolve();
  await running.ready;
  const health = await get(running.server, "/healthz?probe=1");
  assert.equal(health.status, 200);
  assert.equal(health.body, "ok\n");
  assert.equal(health.headers["cache-control"], "no-store");
  assert.deepEqual(running.calls.requests, []);
});

test("health stays unavailable during loader/NLS initialization", async (t) => {
  const gate = deferred();
  const running = await start(t, {
    load: async () => ({ loadCodeWithNls: () => gate.promise }),
  });
  assert.equal((await get(running.server)).status, 503);
  gate.resolve({ createServer: () => running.runtime });
  await running.ready;
  assert.equal((await get(running.server)).status, 200);
});

test("native HTTP requests and WebSocket upgrades including buffered bytes reach the runtime", async (t) => {
  const running = await start(t);
  const bytes = deferred();
  const originalUpgrade = running.runtime.handleUpgrade;
  running.runtime.handleUpgrade = function (req, socket, head) {
    originalUpgrade.call(this, req, socket, head);
    socket.once("data", (data) => bytes.resolve(data.toString()));
  };
  await running.ready;
  const response = await get(running.server, "/version?client=test");
  assert.equal(response.status, 201);
  assert.equal(response.body, "runtime:/version?client=test");
  assert.equal(running.calls.requests[0].url, "/version?client=test");
  const upgraded = await upgrade(t, running.server, "buffered websocket bytes");
  assert.match(upgraded.response, /101 Switching Protocols/);
  assert.equal(running.calls.upgrades[0].req.url, "/socket?token=test");
  assert.ok(running.calls.upgrades[0].head.length > 0);
  assert.equal(await bytes.promise, "buffered websocket bytes");
});

test("request and upgrade failures are forwarded without unhandled rejections", async (t) => {
  const running = await start(t);
  await running.ready;
  const requestError = new Error("request failed");
  running.runtime.handleRequest = async () => {
    throw requestError;
  };
  assert.equal((await get(running.server, "/broken")).status, 500);
  assert.equal(running.calls.errors[0], requestError);
  const upgradeError = new Error("upgrade failed");
  running.runtime.handleUpgrade = () => {
    throw upgradeError;
  };
  const socket = connect({
    host: "127.0.0.1",
    port: running.server.address().port,
  });
  t.after(() => socket.destroy());
  await once(socket, "connect");
  const socketClosed = once(socket, "close");
  socket.write(
    "GET /broken HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n\r\n",
  );
  await socketClosed;
  assert.equal(running.calls.errors[1], upgradeError);
  assert.equal((await get(running.server)).status, 200);
});

test("native client errors are forwarded and receive a bounded bad-request response", async (t) => {
  const running = await start(t);
  await running.ready;
  const socket = connect({
    host: "127.0.0.1",
    port: running.server.address().port,
  });
  t.after(() => socket.destroy());
  await once(socket, "connect");
  const response = once(socket, "data");
  socket.write("not an HTTP request\r\n\r\n");
  assert.match((await response)[0].toString(), /400 Bad Request/);
  assert.ok(running.calls.errors.length > 0);
  assert.equal((await get(running.server)).status, 200);
});

test("failed initialization never produces successful health and closes with nonzero status", async (t) => {
  const gate = deferred();
  const running = await start(t, { create: () => gate.promise });
  assert.equal((await get(running.server)).status, 503);
  gate.reject(new Error("initialization failed"));
  await assert.rejects(running.ready, /initialization failed/);
  assert.equal(await running.closed, 1);
  assert.equal(running.host.exitCode, 1);
  assert.equal(running.server.listening, false);
  assert.match(running.host.errors, /initialization failed/);
  assert.equal(running.calls.disposed, 0);
});

test("loader/NLS failure closes the listener and reports a nonzero status", async (t) => {
  const running = await start(t, {
    load: async () => {
      throw new Error("missing runtime dependency");
    },
  });
  await assert.rejects(running.ready, /missing runtime dependency/);
  assert.equal(await running.closed, 1);
  assert.equal(running.server.listening, false);
});

test("native server errors are forwarded and terminate the listener", async (t) => {
  const running = await start(t);
  await running.ready;
  const error = new Error("listener failed");
  running.server.emit("error", error);
  assert.equal(await running.closed, 1);
  assert.equal(running.calls.errors[0], error);
  assert.equal(running.calls.disposed, 1);
});

test("binding an occupied port fails and removes signal listeners without loading runtime", async (t) => {
  const first = await start(t);
  await first.ready;
  const host = new FakeProcess();
  const files = await fixture(t);
  await assert.rejects(
    launch(
      [
        "--bind-addr",
        `127.0.0.1:${first.server.address().port}`,
        ...files.args,
      ],
      {
        process: host,
        loadRuntime: () => assert.fail("must not load runtime on bind failure"),
      },
    ),
    /EADDRINUSE/,
  );
  assert.equal(host.exitCode, 1);
  assert.equal(host.listenerCount("SIGTERM"), 0);
  assert.equal(host.listenerCount("SIGINT"), 0);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  test(`${signal} disposes the runtime and closes the listener exactly once`, async (t) => {
    const running = await start(t);
    await running.ready;
    running.host.emit(signal);
    assert.equal(await running.closed, 0);
    await running.stop();
    assert.equal(running.calls.disposed, 1);
    assert.equal(running.server.listening, false);
    assert.equal(running.host.listenerCount("SIGTERM"), 0);
    assert.equal(running.host.listenerCount("SIGINT"), 0);
  });
}

test("shutdown is bounded with a hung dispose and destroys upgraded sockets", async (t) => {
  const running = await start(t, { shutdownTimeoutMs: 25 });
  await running.ready;
  running.runtime.dispose = () => new Promise(() => {});
  const upgraded = await upgrade(t, running.server);
  const socketClosed = once(upgraded.socket, "close");
  const started = Date.now();
  assert.equal(await running.stop(), 0);
  assert.ok(Date.now() - started < 1000);
  await socketClosed;
  assert.equal(running.server.listening, false);
});

test("shutdown during initialization is bounded and disposes a runtime that arrives late", async (t) => {
  const gate = deferred();
  const entered = deferred();
  const running = await start(t, {
    create() {
      entered.resolve();
      return gate.promise;
    },
  });
  await entered.promise;
  running.host.emit("SIGTERM");
  assert.equal(await running.closed, 0);
  gate.resolve(running.runtime);
  await running.ready;
  assert.equal(running.calls.disposed, 1);
  assert.equal(running.server.listening, false);
});

test("a disposal error is reported and produces a failed exit", async (t) => {
  const running = await start(t);
  await running.ready;
  running.runtime.dispose = () => {
    throw new Error("dispose failed");
  };
  assert.equal(await running.stop(), 1);
  assert.equal(running.host.exitCode, 1);
  assert.match(running.host.errors, /dispose failed/);
});

test("extension CLI dispatches repeatable installs and versioned inventory with shared arguments", async (t) => {
  const files = await fixture(t);
  const host = new FakeProcess();
  const calls = [];
  const loadRuntime = async () => ({
    loadCodeWithNls: async () => ({
      createServer() {
        assert.fail("CLI must not start a server");
      },
      spawnCli(args) {
        calls.push(args);
        return 0;
      },
    }),
  });
  const install = await launch(
    [
      "--install-extension",
      join(files.root, "one.vsix"),
      "--install-extension",
      join(files.root, "two.vsix"),
      "--force",
      ...files.args,
    ],
    { process: host, loadRuntime },
  );
  assert.equal(install.mode, "cli");
  assert.equal(install.exitCode, 0);
  assert.deepEqual(calls[0]["install-extension"], [
    join(files.root, "one.vsix"),
    join(files.root, "two.vsix"),
  ]);
  assert.equal(calls[0].force, true);
  assert.equal(calls[0]["list-extensions"], undefined);
  await launch(["--list-extensions", "--show-versions", ...files.args], {
    process: host,
    loadRuntime,
  });
  assert.equal(calls[1]["list-extensions"], true);
  assert.equal(calls[1]["show-versions"], true);
  assert.equal(calls[1]["install-extension"], undefined);
  for (const args of calls) {
    assert.equal(args["user-data-dir"], await realpath(files.data));
    assert.equal(args["extensions-dir"], await realpath(files.extensions));
    assert.deepEqual(await readdir(args["builtin-extensions-dir"]), []);
    assert.equal(args["accept-server-license-terms"], true);
    assert.equal(args["without-connection-token"], true);
    assert.equal(args["disable-workspace-trust"], undefined);
    assert.equal(args["disable-telemetry"], true);
    assert.equal(args["disable-update-check"], true);
  }
});

test("extension CLI preserves failed return status, existing exitCode and rejected operations", async (t) => {
  const files = await fixture(t);
  const host = new FakeProcess();
  const invoke = (spawnCli) =>
    launch(["--list-extensions", ...files.args], {
      process: host,
      loadRuntime: async () => ({
        loadCodeWithNls: async () => ({ spawnCli }),
      }),
    });
  assert.equal((await invoke(() => 7)).exitCode, 7);
  assert.equal(host.exitCode, 7);
  await invoke(() => undefined);
  assert.equal(host.exitCode, 7);
  await assert.rejects(
    invoke(() => {
      throw new Error("bad archive");
    }),
    /bad archive/,
  );
});

test("CLI does not replace the exit scheduled by the copied API or capture its output", async (t) => {
  const files = await fixture(t);
  for (const status of [0, 7]) {
    const result = await child(`
      import { launch } from ${JSON.stringify(launcherUrl)};
      await launch(${JSON.stringify(["--list-extensions", "--show-versions", ...files.args])}, {
        loadRuntime: async () => ({ loadCodeWithNls: async () => ({
          spawnCli() {
            process.stdout.write('fixture.extension@1.2.3\\n');
            setTimeout(() => process.exit(${status}), 0);
          }
        }) })
      });
    `);
    assert.equal(result.code, status);
    assert.equal(result.stdout, "fixture.extension@1.2.3\n");
  }
});

test("host processes shut down on real signals even when runtime services retain handles", async (t) => {
  const files = await fixture(t);
  for (const signal of ["SIGTERM", "SIGINT"]) {
    const result = await child(`
      import { launch } from ${JSON.stringify(launcherUrl)};
      const running = await launch(${JSON.stringify(["--bind-addr", "127.0.0.1:0", ...files.args])}, {
        shutdownTimeoutMs: 50,
        loadRuntime: async () => ({ loadCodeWithNls: async () => ({
          createServer() {
            setInterval(() => {}, 1000);
            return { dispose() { process.stdout.write('disposed\\n'); } };
          }
        }) })
      });
      await running.ready;
      process.kill(process.pid, ${JSON.stringify(signal)});
      process.exit(await running.closed);
    `);
    assert.equal(result.code, 0);
    assert.equal(result.signal, null);
    assert.equal(result.stdout, "disposed\n");
  }
});

test("CLI returned failure and thrown failure remain nonzero in a host process", async (t) => {
  const files = await fixture(t);
  for (const operation of [
    "return 9;",
    "throw new Error('installation failed');",
  ]) {
    const result = await child(`
      import { launch } from ${JSON.stringify(launcherUrl)};
      try {
        await launch(${JSON.stringify(["--install-extension", join(files.root, "bad.vsix"), "--force", ...files.args])}, {
          loadRuntime: async () => ({ loadCodeWithNls: async () => ({ spawnCli() { ${operation} } }) })
        });
      } catch (error) { process.stderr.write(error.message); process.exitCode = 1; }
    `);
    assert.equal(result.code, operation.startsWith("return") ? 9 : 1);
  }
});

test("entrypoint help and invalid arguments run from an unrelated cwd without importing runtime", async () => {
  const run = (argv) =>
    new Promise((resolve, reject) => {
      const processHandle = spawn(process.execPath, [launcherPath, ...argv], {
        cwd: tmpdir(),
      });
      let output = "";
      let errors = "";
      processHandle.stdout.on("data", (text) => {
        output += text;
      });
      processHandle.stderr.on("data", (text) => {
        errors += text;
      });
      processHandle.on("error", reject);
      processHandle.on("close", (code) => resolve({ code, output, errors }));
    });
  assert.equal((await run(["--help"])).code, 0);
  const invalid = await run(["--disable-workspace-trust"]);
  assert.equal(invalid.code, 1);
  assert.match(invalid.errors, /Unknown argument/);
});
