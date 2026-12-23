#!/usr/bin/env node
import { existsSync } from "node:fs";
import { mkdir, readFile, realpath } from "node:fs/promises";
import type { IncomingMessage, Server, ServerResponse } from "node:http";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import { fileURLToPath } from "node:url";

import type { Pipe } from "./pipe/index.js";
import type { Relay } from "./relay/index.js";

// The launcher runs from two layouts: the bundled artifact, where the runtime
// and the relay sit beside server.mjs, and the workspace, where they sit under
// the package root. Both stay outside the bundle: the relay is loaded lazily
// and the facade writer resolves the extension sources beside its own file.
function entryUrl(...candidates: string[]): URL {
  for (const candidate of candidates) {
    const url = new URL(candidate, import.meta.url);
    if (existsSync(fileURLToPath(url))) return url;
  }
  throw new Error(`Cannot find ${candidates[0]} beside ${import.meta.url}`);
}

const runtimeEntryUrl = () =>
  entryUrl(
    "node_modules/@rustty/vscode-server-worker/out/server-main.js",
    "../node_modules/@rustty/vscode-server-worker/out/server-main.js",
    `node_modules/@rustty/vscode-server-worker-${process.platform}-${process.arch}/out/server-main.js`,
    `../node_modules/@rustty/vscode-server-worker-${process.platform}-${process.arch}/out/server-main.js`,
  );
const relayEntryUrl = () => entryUrl("./relay.js", "./relay/index.js");
const pipeEntryUrl = () => entryUrl("./pipe.js", "./pipe/index.js");
const galleryEntryUrl = () => entryUrl("./gallery.js", "./gallery/index.js");
/** The route that answers with the runtime's own extension scan. */
const SCAN_ROUTE = "/scan-extensions";
/** The prefix the launcher's own gallery routes answer under. */
const GALLERY_PREFIX = "/gallery/";
/**
 * The writer that packages the bundled language facade as a `.vsix`. It sits
 * under the package root in the workspace and beside the launcher in the
 * artifact, so both layouts are probed.
 */
const facadeEntryUrl = () =>
  entryUrl("scripts/facade-package.js", "../scripts/facade-package.js");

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
  --pipe-bind-addr <address>  Same address forms as --bind-addr. Starts the
                            loopback listener ttyx bridges one WebSocket to;
                            every connection starts one node extension-host
                            session. No pipe starts without this option.
  --gallery-url <url>        The extension registry the gallery routes read,
                            as an http(s) URL. Without it every gallery route
                            reports that no registry is configured.
  --user-data-dir <dir>      Default: the platform data dir under rustty/,
                            e.g. $HOME/.local/share/rustty/data on Linux,
                            ~/Library/Application Support/rustty/data on
                            macOS, %APPDATA%\\rustty\\data on Windows.
                            Created and resolved to a canonical path.
  --extensions-dir <dir>     Default: the matching platform data dir under
                            rustty/extensions. Created and resolved to a
                            canonical path.
  --install-extension <vsix> Install a local .vsix file; repeatable.
  --force                   Replace an already installed extension (install only).
  --list-extensions         List installed extensions, not active extensions.
  --show-versions           Include versions (list only).
  --write-facade            Write the bundled language facade as a versioned
                            .vsix under <user-data-dir>/ttyx-facade/ and print
                            {"id","version","path"} as one JSON line. Never
                            loads the runtime.
  --disable-telemetry       Telemetry is disabled in every mode.
  --disable-update-check    Accepted for callers; the runtime has no update check.
  --help                    Show this help without loading the runtime.

Requires host Node.js 24 or newer, compatible with the runtime dependencies.
The loopback listener is unauthenticated and development-only. No web workbench
or Hermes services are provided. Workspace trust is not disabled.
GET /healthz returns 200 only after runtime initialization, otherwise 503.
GET /scan-extensions returns the runtime's own extension scan as JSON, and
opens no extension-host connection.
GET /gallery/search, GET /gallery/extensions/<namespace>/<name>[/<version>] and
GET /gallery/icon?path=<registry-relative path> read the configured registry
and open no extension-host connection.
`;

export interface LauncherOptions {
  "bind-addr"?: string;
  "lsp-bind-addr"?: string;
  "pipe-bind-addr"?: string;
  "gallery-url"?: string;
  "user-data-dir"?: string;
  "extensions-dir"?: string;
  "install-extension"?: string[];
  "disable-telemetry"?: true;
  "disable-update-check"?: true;
  force?: true;
  "list-extensions"?: true;
  "show-versions"?: true;
  "write-facade"?: true;
  help?: true;
}

export interface LoopbackListener {
  host: string;
  port: number;
}

export type LauncherConfig =
  | { mode: "help" }
  | { mode: "facade"; options: LauncherOptions }
  | { mode: "cli"; options: LauncherOptions }
  | {
      mode: "server";
      host: string;
      port: number;
      relay: LoopbackListener | null;
      pipe: LoopbackListener | null;
      options: LauncherOptions;
    };

export interface FacadePackage {
  id: string;
  version: string;
  path: string;
}

interface RuntimeServer {
  handleRequest(req: IncomingMessage, res: ServerResponse): unknown;
  handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): unknown;
  handleServerError(error: unknown): unknown;
  dispose(): Promise<void> | void;
}

interface RuntimeCode {
  spawnCli(): Promise<void>;
  createServer(address: unknown): Promise<RuntimeServer>;
}

interface RuntimeLoader {
  loadCodeWithNls(): Promise<RuntimeCode>;
}

interface HostProcess {
  argv: string[];
  execPath?: string;
  env: Record<string, string | undefined>;
  exitCode?: number | string | null;
  stdout: { write(text: string): void };
  stderr: { write(text: string): void };
  on(signal: "SIGTERM" | "SIGINT", listener: () => void): unknown;
  removeListener(signal: "SIGTERM" | "SIGINT", listener: () => void): unknown;
}

export interface LaunchDependencies {
  loadRuntime?: () => Promise<RuntimeLoader>;
  process?: HostProcess;
  shutdownTimeoutMs?: number;
}

export type LaunchResult =
  | { mode: "help" }
  | { mode: "facade"; facade: FacadePackage }
  | { mode: "cli" }
  | {
      mode: "server";
      server: Server;
      ready: Promise<void>;
      closed: Promise<number>;
      stop(code?: number): Promise<number>;
      readonly relay: Relay | null;
      readonly pipe: Pipe | null;
    };

export function parseArguments(argv: string[]): LauncherConfig {
  const values = new Set([
    "--bind-addr",
    "--lsp-bind-addr",
    "--pipe-bind-addr",
    "--gallery-url",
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
  const options: Record<string, string | string[] | true> = {};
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
        const installed = (options[key] as string[] | undefined) ?? [];
        installed.push(resolve(value));
        options[key] = installed;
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
  const gallery = options["gallery-url"] as string | undefined;
  if (gallery !== undefined) {
    let parsed: URL | null = null;
    try {
      parsed = new URL(gallery);
    } catch {
      parsed = null;
    }
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:"))
      throw new Error("--gallery-url must be an http(s) URL");
  }
  if (options["write-facade"]) {
    for (const flag of [
      "--bind-addr",
      "--lsp-bind-addr",
      "--pipe-bind-addr",
      "--gallery-url",
      "--install-extension",
      "--list-extensions",
      "--force",
      "--show-versions",
    ]) {
      if (options[flag.slice(2)])
        throw new Error(`--write-facade cannot be combined with ${flag}`);
    }
    return { mode: "facade", options: options as LauncherOptions };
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
    if (options["pipe-bind-addr"])
      throw new Error("--pipe-bind-addr is not valid in extension CLI mode");
    if (gallery !== undefined)
      throw new Error("--gallery-url is not valid in extension CLI mode");
    return { mode: "cli", options: options as LauncherOptions };
  }
  if (!options["bind-addr"]) throw new Error("Required argument: --bind-addr");
  const listener = parseLoopback("--bind-addr", options["bind-addr"] as string);
  return {
    mode: "server",
    host: listener.host,
    port: listener.port,
    relay: options["lsp-bind-addr"]
      ? parseLoopback("--lsp-bind-addr", options["lsp-bind-addr"] as string)
      : null,
    pipe: options["pipe-bind-addr"]
      ? parseLoopback("--pipe-bind-addr", options["pipe-bind-addr"] as string)
      : null,
    options: options as LauncherOptions,
  };
}

function parseLoopback(flag: string, value: string): LoopbackListener {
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

function defaultDirectory(leaf: string): string {
  const home = homedir();
  if (process.platform === "win32") {
    return join(
      process.env.APPDATA || join(home, "AppData", "Roaming"),
      "rustty",
      leaf,
    );
  }
  if (process.platform === "darwin") {
    return join(home, "Library", "Application Support", "rustty", leaf);
  }
  return join(
    process.env.XDG_DATA_HOME || join(home, ".local", "share"),
    "rustty",
    leaf,
  );
}

type RuntimeDirectories = Record<"user-data-dir" | "extensions-dir", string>;

async function runtimeDirectories(
  options: LauncherOptions,
): Promise<RuntimeDirectories> {
  const defaults: RuntimeDirectories = {
    "user-data-dir": defaultDirectory("data"),
    "extensions-dir": defaultDirectory("extensions"),
  };
  const directories = {} as RuntimeDirectories;
  for (const key of ["user-data-dir", "extensions-dir"] as const) {
    const directory = resolve(options[key] ?? defaults[key]);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    directories[key] = await realpath(directory);
  }
  return directories;
}

// The runtime reads its arguments from process.argv when its code loads.
function runtimeArguments(
  options: LauncherOptions,
  directories: RuntimeDirectories,
): string[] {
  const argv = [
    `--user-data-dir=${directories["user-data-dir"]}`,
    `--extensions-dir=${directories["extensions-dir"]}`,
    "--without-connection-token",
    "--accept-server-license-terms",
    "--disable-telemetry",
  ];
  for (const extension of options["install-extension"] ?? [])
    argv.push(`--install-extension=${extension}`);
  for (const key of ["force", "list-extensions", "show-versions"] as const) {
    if (options[key]) argv.push(`--${key}`);
  }
  return argv;
}

export async function launch(
  argv: string[],
  {
    loadRuntime = () =>
      import(runtimeEntryUrl().href) as Promise<RuntimeLoader>,
    process: hostProcess = process,
    shutdownTimeoutMs = 3000,
  }: LaunchDependencies = {},
): Promise<LaunchResult> {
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
    const { writeFacadePackage } = (await import(facadeEntryUrl().href)) as {
      writeFacadePackage: (userDataDir: string) => Promise<FacadePackage>;
    };
    const facade = await writeFacadePackage(await realpath(directory));
    hostProcess.stdout.write(`${JSON.stringify(facade)}\n`);
    return { mode: "facade", facade };
  }
  const directories = await runtimeDirectories(config.options);
  const loadCode = async (): Promise<RuntimeCode> => {
    hostProcess.argv = [
      hostProcess.execPath ?? process.execPath,
      fileURLToPath(runtimeEntryUrl()),
      ...runtimeArguments(config.options, directories),
    ];
    const loader = await loadRuntime();
    return loader.loadCodeWithNls();
  };
  if (config.mode === "cli") {
    const code = await loadCode();
    // spawnCli schedules its own process.exit; an eager exit would mask failures.
    await code.spawnCli();
    return { mode: "cli" };
  }

  let runtime: RuntimeServer | undefined;
  let relay: Relay | null = null;
  let pipe: Pipe | null = null;
  let state = "starting";
  let stopPromise: Promise<number> | undefined;
  let finish!: (code: number) => void;
  let exitCode = 0;
  const sockets = new Set<Duplex>();
  const closed = new Promise<number>((resolveClosed) => {
    finish = resolveClosed;
  });
  const report = (error: unknown) => {
    hostProcess.stderr.write(
      `VS Code server: ${String((error as Error | null)?.message ?? error).slice(0, 4096)}\n`,
    );
  };
  const relayLog = (message: string) => {
    hostProcess.stderr.write(`${String(message).slice(0, 4096)}\n`);
  };
  const forwardError = (error: unknown) => {
    report(error);
    try {
      Promise.resolve(runtime?.handleServerError(error)).catch(report);
    } catch (forwardingError) {
      report(forwardingError);
    }
  };
  /**
   * Answers with the runtime's own extension scan — its remote authority, its
   * environment data and one description per scanned extension — through the
   * management connection alone, so a scan never starts an extension host.
   */
  const answerScan = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    if (req.method !== "GET") {
      res.writeHead(405, { Allow: "GET" }).end();
      return;
    }
    try {
      const { scanRuntimeExtensions } = (await import(
        pipeEntryUrl().href
      )) as typeof import("./pipe/index.js");
      const scanned = await scanRuntimeExtensions({
        runtime: {
          host: config.host,
          port: (server.address() as { port: number }).port,
        },
        log: relayLog,
      });
      try {
        const body = JSON.stringify({
          authority: scanned.authority,
          environment: scanned.environment,
          extensions: scanned.extensions,
        });
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Cache-Control": "no-store",
          "Content-Length": Buffer.byteLength(body),
        });
        res.end(body);
      } finally {
        scanned.close();
      }
    } catch (error) {
      report(error);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      res.writeHead(502, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      });
      res.end(
        JSON.stringify({
          error: "scan_failed",
          message: String((error as Error | null)?.message ?? error).slice(
            0,
            4096,
          ),
        }),
      );
    }
  };
  /**
   * The runtime version a gallery row is checked against, read from the
   * runtime's own `product.json` — the file the runtime itself reads — or from
   * the copy that sits beside the launcher in the artifact. `null` leaves a
   * row's compatibility unknown rather than guessing it.
   */
  const readRuntimeVersion = async (): Promise<string | null> => {
    const candidates: URL[] = [];
    try {
      candidates.push(new URL("../product.json", runtimeEntryUrl()));
    } catch {
      // A launcher without the runtime beside it still has the artifact copy.
    }
    candidates.push(new URL("./product.json", import.meta.url));
    for (const url of candidates) {
      try {
        const parsed = JSON.parse(await readFile(fileURLToPath(url), "utf8")) as {
          version?: unknown;
        };
        if (typeof parsed.version === "string") return parsed.version;
      } catch {
        // Try the next candidate.
      }
    }
    return null;
  };
  let gallery:
    | {
        registry: InstanceType<
          (typeof import("./gallery/index.js"))["Registry"]
        > | null;
        version: Promise<string | null>;
      }
    | undefined;
  /**
   * Answers the gallery routes from the configured registry alone, so a
   * gallery request opens no extension-host connection.
   */
  const answerGalleryRoute = async (
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    try {
      const module = (await import(galleryEntryUrl().href)) as typeof import("./gallery/index.js");
      gallery ??= {
        registry: config.options["gallery-url"]
          ? new module.Registry({ base: config.options["gallery-url"] })
          : null,
        version: readRuntimeVersion(),
      };
      await module.answerGallery(req, res, {
        registry: gallery.registry,
        runtimeVersion: await gallery.version,
        runtime: {
          host: config.host,
          port: (server.address() as { port: number }).port,
        },
        cacheDirectory: join(directories["user-data-dir"], "gallery-cache"),
      });
    } catch (error) {
      report(error);
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const body = JSON.stringify({
        error: "gallery_failed",
        message: String((error as Error | null)?.message ?? error).slice(0, 4096),
      });
      res.writeHead(500, {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
        "Content-Length": Buffer.byteLength(body),
      });
      res.end(body);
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
    if (req.url?.split("?")[0] === SCAN_ROUTE) {
      void answerScan(req, res);
      return;
    }
    if (req.url?.split("?")[0].startsWith(GALLERY_PREFIX)) {
      void answerGalleryRoute(req, res);
      return;
    }
    Promise.resolve()
      .then(() => (runtime as RuntimeServer).handleRequest(req, res))
      .catch((error: unknown) => {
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
      .then(() => (runtime as RuntimeServer).handleUpgrade(req, socket, head))
      .catch((error: unknown) => {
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

  async function stop(code = 0): Promise<number> {
    if (code) exitCode = code;
    if (stopPromise) return stopPromise;
    state = "stopping";
    stopPromise = (async () => {
      let timeout: NodeJS.Timeout | undefined;
      const deadline = new Promise<void>((resolveDeadline) => {
        timeout = setTimeout(resolveDeadline, shutdownTimeoutMs);
      });
      const listenerClosed = new Promise<void>((resolveClosed) => {
        server.close(() => resolveClosed());
        server.closeIdleConnections();
      });
      const disposed = Promise.resolve()
        .then(async () => {
          await pipe?.close();
          pipe = null;
          await relay?.close();
          relay = null;
          delete hostProcess.env.TTYX_LSP_FACADE;
          await runtime?.dispose();
        })
        .catch((error: unknown) => {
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
    await new Promise<void>((resolveListening, rejectListening) => {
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
      const code = await loadCode();
      if (state !== "starting") return;
      runtime = await code.createServer(server.address());
      if (state !== "starting") {
        await runtime.dispose();
        return;
      }
      if (config.relay) {
        const { startRelay } = (await import(
          relayEntryUrl().href
        )) as typeof import("./relay/index.js");
        const started = await startRelay({
          host: config.relay.host,
          port: config.relay.port,
          runtime: {
            host: config.host,
            port: (server.address() as { port: number }).port,
          },
          userDataDir: directories["user-data-dir"],
          log: relayLog,
        });
        if (state !== "starting") {
          await started.close();
          await runtime.dispose();
          return;
        }
        relay = started;
        hostProcess.env.TTYX_LSP_FACADE = started.address;
      }
      if (config.pipe) {
        const { startPipe } = (await import(
          pipeEntryUrl().href
        )) as typeof import("./pipe/index.js");
        const started = await startPipe({
          host: config.pipe.host,
          port: config.pipe.port,
          runtime: {
            host: config.host,
            port: (server.address() as { port: number }).port,
          },
          log: relayLog,
        });
        if (state !== "starting") {
          await started.close();
          await runtime.dispose();
          return;
        }
        pipe = started;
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
    get pipe() {
      return pipe;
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
      `VS Code launcher: ${String((error as Error | null)?.message ?? error).slice(0, 4096)}\n`,
    );
    process.exit(1);
  }
}
