#!/usr/bin/env node
import { mkdir, readdir, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HELP = `Usage:
  node server/server.mjs --bind-addr 127.0.0.1:<port> [--user-data-dir <data>] \\
    [--extensions-dir <extensions>] --disable-telemetry --disable-update-check
  node server/server.mjs --bind-addr 127.0.0.1:<port> --lsp-bind-addr 127.0.0.1:<port> \\
    [--user-data-dir <data>] [--extensions-dir <extensions>] \\
    --disable-telemetry --disable-update-check
  node server/server.mjs --install-extension <file.vsix> [--install-extension <file.vsix> ...] \\
    [--force] [--user-data-dir <data>] [--extensions-dir <extensions>]
  node server/server.mjs --list-extensions [--show-versions] \\
    [--user-data-dir <data>] [--extensions-dir <extensions>]
  node server/server.mjs --write-facade [--user-data-dir <data>]
  node server/server.mjs --help

Options:
  --bind-addr <address>       Literal 127.0.0.1:<port> or [::1]:<port> only.
                            Port range: 0-65535 (0 selects an available port).
  --lsp-bind-addr <address>   Same address forms as --bind-addr. Starts ttyx's
                            language relay in server mode and exports its
                            address as TTYX_LSP_FACADE. No relay starts without
                            this option.
  --user-data-dir <dir>      Default: $HOME/.local/share/rustty/data.
                            Created and resolved to a canonical path.
  --extensions-dir <dir>     Default: $HOME/.local/share/rustty/extensions.
                            Created and resolved to a canonical path.
  --install-extension <vsix> Install a local .vsix file; repeatable.
  --force                   Replace an already installed extension (install only).
  --list-extensions         List installed extensions, not active extensions.
  --show-versions           Include versions (list only).
  --write-facade            Write the bundled language facade as a versioned
                            .vsix under <user-data-dir>/ttyx-facade/ and print
                            {"id","version","path"} as one JSON line. Never
                            loads the runtime.
  --disable-telemetry       Telemetry is disabled in every mode.
  --disable-update-check    Update checks are disabled in every mode.
  --help                    Show this help without loading the runtime.

Requires host Node.js 22 or newer, compatible with the runtime dependencies.
The loopback listener is unauthenticated and development-only. No web workbench
or Hermes services are provided. Workspace trust is not disabled.
GET /healthz returns 200 only after runtime initialization, otherwise 503.
`;

export function parseArguments(argv) {
  const values = new Set([
    "--bind-addr",
    "--lsp-bind-addr",
    "--user-data-dir",
    "--extensions-dir",
    "--install-extension",
  ]);
  const switches = new Set([
    "--disable-telemetry",
    "--disable-update-check",
    "--force",
    "--list-extensions",
    "--show-versions",
    "--write-facade",
    "--help",
  ]);
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!values.has(flag) && !switches.has(flag)) {
      throw new Error(`Unknown argument: ${flag}`);
    }
    const key = flag.slice(2);
    if (Object.hasOwn(options, key) && key !== "install-extension") {
      throw new Error(`Duplicate argument: ${flag}`);
    }
    if (values.has(flag)) {
      const value = argv[++i];
      if (
        value === undefined ||
        !value.trim() ||
        value.startsWith("-") ||
        value.includes("\0")
      ) {
        throw new Error(`Missing or invalid value for ${flag}`);
      }
      if (key === "install-extension") {
        if (!/\.vsix$/i.test(value))
          throw new Error("--install-extension requires a local .vsix path");
        options[key] ??= [];
        options[key].push(resolve(value));
      } else {
        options[key] = value;
      }
    } else {
      options[key] = true;
    }
  }
  if (options.help) {
    if (argv.length !== 1) throw new Error("--help must be used alone");
    return { mode: "help" };
  }
  if (options["write-facade"]) {
    for (const flag of [
      "--bind-addr",
      "--lsp-bind-addr",
      "--install-extension",
      "--list-extensions",
      "--force",
      "--show-versions",
    ]) {
      if (options[flag.slice(2)])
        throw new Error(`--write-facade cannot be combined with ${flag}`);
    }
    return { mode: "facade", options };
  }
  const installing = Boolean(options["install-extension"]);
  const listing = Boolean(options["list-extensions"]);
  if (installing && listing)
    throw new Error("Install and list modes are mutually exclusive");
  if (options.force && !installing)
    throw new Error("--force requires --install-extension");
  if (options["show-versions"] && !listing)
    throw new Error("--show-versions requires --list-extensions");
  if (installing || listing) {
    if (options["bind-addr"])
      throw new Error("--bind-addr is not valid in extension CLI mode");
    if (options["lsp-bind-addr"])
      throw new Error("--lsp-bind-addr is not valid in extension CLI mode");
    return { mode: "cli", options };
  }
  if (!options["bind-addr"]) throw new Error("Required argument: --bind-addr");
  const listener = parseLoopback("--bind-addr", options["bind-addr"]);
  return {
    mode: "server",
    host: listener.host,
    port: listener.port,
    relay: options["lsp-bind-addr"]
      ? parseLoopback("--lsp-bind-addr", options["lsp-bind-addr"])
      : null,
    options,
  };
}

function parseLoopback(flag, value) {
  const match = /^(127\.0\.0\.1|\[::1\]):([0-9]{1,5})$/.exec(value);
  if (!match || Number(match[2]) > 65535) {
    throw new Error(
      `${flag} must be 127.0.0.1:<port> or [::1]:<port>, with port 0-65535`,
    );
  }
  return {
    host: match[1] === "[::1]" ? "::1" : match[1],
    port: Number(match[2]),
  };
}

function defaultDirectory(leaf) {
  return join(homedir(), ".local", "share", "rustty", leaf);
}

async function runtimeArguments(options) {
  const args = {
    _: [],
    "accept-server-license-terms": true,
    "without-connection-token": true,
    "disable-telemetry": true,
    "disable-update-check": true,
    // The copied bundle calls this unconditionally; extension hosting needs no shell services.
    initShell: () => {},
  };
  const defaults = {
    "user-data-dir": defaultDirectory("data"),
    "extensions-dir": defaultDirectory("extensions"),
  };
  for (const key of ["user-data-dir", "extensions-dir"]) {
    const directory = resolve(options[key] ?? defaults[key]);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    args[key] = await realpath(directory);
  }
  const builtin = join(args["user-data-dir"], ".ttyx-empty-builtin-extensions");
  await mkdir(builtin, { recursive: true, mode: 0o700 });
  args["builtin-extensions-dir"] = await realpath(builtin);
  if (
    args["builtin-extensions-dir"] !== builtin ||
    args["extensions-dir"] === builtin ||
    (await readdir(builtin)).length
  ) {
    throw new Error(
      `Built-in extension directory must be empty and beneath user data: ${builtin}`,
    );
  }
  for (const key of [
    "install-extension",
    "force",
    "list-extensions",
    "show-versions",
  ]) {
    if (Object.hasOwn(options, key)) args[key] = options[key];
  }
  return args;
}

export async function launch(
  argv,
  {
    loadRuntime = () => import("../lib/server-main.js"),
    process: hostProcess = process,
    shutdownTimeoutMs = 3000,
  } = {},
) {
  const config = parseArguments(argv);
  if (config.mode === "help") {
    hostProcess.stdout.write(HELP);
    return { mode: "help" };
  }
  if (config.mode === "facade") {
    const directory = resolve(
      config.options["user-data-dir"] ?? defaultDirectory("data"),
    );
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const { writeFacadePackage } = await import("../scripts/facade-package.js");
    const facade = await writeFacadePackage(await realpath(directory));
    hostProcess.stdout.write(`${JSON.stringify(facade)}\n`);
    return { mode: "facade", facade };
  }
  const args = await runtimeArguments(config.options);
  if (config.mode === "cli") {
    const loader = await loadRuntime();
    const code = await loader.loadCodeWithNls();
    const result = await code.spawnCli(args);
    // spawnCli schedules its own process.exit; an eager exit would mask failures.
    if (Number.isInteger(result)) hostProcess.exitCode = result;
    return { mode: "cli", exitCode: result };
  }

  let runtime;
  let relay = null;
  let state = "starting";
  let stopPromise;
  let finish;
  let exitCode = 0;
  const sockets = new Set();
  const closed = new Promise((resolveClosed) => {
    finish = resolveClosed;
  });
  const report = (error) => {
    hostProcess.stderr.write(
      `VS Code server: ${String(error?.message ?? error).slice(0, 4096)}\n`,
    );
  };
  const relayLog = (message) => {
    hostProcess.stderr.write(`${String(message).slice(0, 4096)}\n`);
  };
  const forwardError = (error) => {
    report(error);
    try {
      Promise.resolve(runtime?.handleServerError(error)).catch(report);
    } catch (forwardingError) {
      report(forwardingError);
    }
  };
  const server = createServer((req, res) => {
    if (req.url?.split("?")[0] === "/healthz") {
      res.writeHead(state === "ready" ? 200 : 503, {
        "Content-Type": "text/plain",
        "Cache-Control": "no-store",
      });
      res.end(state === "ready" ? "ok\n" : "not ready\n");
      return;
    }
    if (state !== "ready") {
      res.writeHead(503, { "Content-Type": "text/plain" });
      res.end("not ready\n");
      return;
    }
    Promise.resolve()
      .then(() => runtime.handleRequest(req, res))
      .catch((error) => {
        forwardError(error);
        if (res.headersSent) res.destroy();
        else {
          res.writeHead(500, { "Content-Type": "text/plain" });
          res.end("Internal server error\n");
        }
      });
  });
  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.once("close", () => sockets.delete(socket));
    socket.on("error", forwardError);
  });
  server.on("upgrade", (req, socket, head) => {
    if (state !== "ready") {
      socket.end(
        "HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
      );
      return;
    }
    // The copied API reads from the socket, including HTTP parser leftovers.
    if (head.length) socket.unshift(head);
    Promise.resolve()
      .then(() => runtime.handleUpgrade(req, socket, head))
      .catch((error) => {
        forwardError(error);
        socket.destroy();
      });
  });
  server.on("clientError", (error, socket) => {
    forwardError(error);
    if (socket.writable)
      socket.end(
        "HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
      );
    else socket.destroy();
  });

  async function stop(code = 0) {
    if (code) exitCode = code;
    if (stopPromise) return stopPromise;
    state = "stopping";
    stopPromise = (async () => {
      let timeout;
      const deadline = new Promise((resolveDeadline) => {
        timeout = setTimeout(resolveDeadline, shutdownTimeoutMs);
      });
      const listenerClosed = new Promise((resolveClosed) => {
        server.close(() => resolveClosed());
        server.closeIdleConnections();
      });
      const disposed = Promise.resolve()
        .then(async () => {
          await relay?.close();
          relay = null;
          delete hostProcess.env.TTYX_LSP_FACADE;
          await runtime?.dispose();
        })
        .catch((error) => {
          exitCode = 1;
          report(error);
        });
      await Promise.race([Promise.all([listenerClosed, disposed]), deadline]);
      clearTimeout(timeout);
      server.closeAllConnections();
      // closeAllConnections deliberately excludes upgraded WebSocket sockets.
      for (const socket of sockets) socket.destroy();
      hostProcess.removeListener("SIGTERM", onSignal);
      hostProcess.removeListener("SIGINT", onSignal);
      if (exitCode) hostProcess.exitCode = exitCode;
      finish(exitCode);
      return exitCode;
    })();
    return stopPromise;
  }
  function onSignal() {
    void stop();
  }
  hostProcess.on("SIGTERM", onSignal);
  hostProcess.on("SIGINT", onSignal);
  server.on("error", (error) => {
    forwardError(error);
    state = "failed";
    void stop(1);
  });

  try {
    await new Promise((resolveListening, rejectListening) => {
      server.once("error", rejectListening);
      server.listen(config.port, config.host, () => {
        server.removeListener("error", rejectListening);
        resolveListening();
      });
    });
  } catch (error) {
    await stop(1);
    throw error;
  }
  // Return the listener before initialization so readiness can be observed as 503.
  const ready = (async () => {
    try {
      const loader = await loadRuntime();
      const code = await loader.loadCodeWithNls();
      if (state !== "starting") return;
      runtime = await code.createServer(server.address(), args);
      if (state !== "starting") {
        await runtime.dispose();
        return;
      }
      if (config.relay) {
        const { startRelay } = await import("./relay/index.js");
        const started = await startRelay({
          host: config.relay.host,
          port: config.relay.port,
          runtime: { host: config.host, port: server.address().port },
          userDataDir: args["user-data-dir"],
          log: relayLog,
        });
        if (state !== "starting") {
          await started.close();
          await runtime.dispose();
          return;
        }
        relay = started;
        hostProcess.env.TTYX_LSP_FACADE = relay.address;
      }
      state = "ready";
    } catch (error) {
      forwardError(error);
      state = "failed";
      // Let already queued readiness probes observe failure before closing.
      setImmediate(() => {
        void stop(1);
      });
      throw error;
    }
  })();
  // The caller can await ready, but failures must also clean up without a caller.
  void ready.catch(() => {});
  return {
    mode: "server",
    server,
    ready,
    closed,
    stop,
    get relay() {
      return relay;
    },
  };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const launched = await launch(process.argv.slice(2));
    if (launched.mode === "server") {
      // Runtime services may retain subprocess/IPC handles after disposal. Exit
      // after bounded cleanup; Rust remains responsible for the process group.
      process.exit(await launched.closed);
    }
  } catch (error) {
    process.stderr.write(
      `VS Code launcher: ${String(error?.message ?? error).slice(0, 4096)}\n`,
    );
    process.exit(1);
  }
}
