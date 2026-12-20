import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

import {
  decodeMessage,
  deserialize,
  NAME_BY_NID,
  NID,
  Rpc,
  serialize,
  Wire,
} from "@ttyx/vscode-protocol";
import { startRelay } from "../relay/index.js";
import { authorityOf } from "../relay/uri.js";

const require = createRequire(import.meta.url);
const { MessageStream } = require("../../common/framing.js");
const { parseAddress } = require("../../common/pairing.js");

const UPGRADE_RESPONSE =
  "HTTP/1.1 101 Switching Protocols\r\n" +
  "Upgrade: websocket\r\n" +
  "Connection: Upgrade\r\n" +
  "Sec-WebSocket-Accept: ZmFrZQ==\r\n\r\n";

const REFUSED_UPGRADE =
  "HTTP/1.1 503 Service Unavailable\r\n" +
  "Connection: close\r\n" +
  "Content-Length: 0\r\n\r\n";

const REMOTE = (authority, path) => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority,
  path,
  query: "",
  fragment: "",
});

export function fixtureExtension(authority = "") {
  return {
    identifier: { value: "fixture.language" },
    name: "language",
    displayName: "Fixture language",
    publisher: "fixture",
    version: "1.0.0",
    activationEvents: ["*"],
    extensionLocation: REMOTE(authority, "/fixture/extensions/language"),
    contributes: {
      languages: [{ id: "fixture", extensions: [".fix"] }],
      configuration: {
        title: "Fixture",
        properties: {
          "fixture.setting": { type: "string", default: "contributed-default" },
        },
      },
    },
  };
}

export async function waitFor(
  check,
  { timeoutMs = 15000, intervalMs = 5, message = "condition" } = {},
) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline)
      throw new Error(`timed out waiting for ${message}`);
    await delay(intervalMs);
  }
}

// A fixture VS Code server: it speaks the upgrade, PersistentProtocol, channel
// and RPC layers the relay uses, and records everything the relay sends. The
// fixture is driven either by its own listener or by an HTTP server that hands
// it an upgraded socket, which is how the launcher's own routes reach it.
export function createFixtureRuntime(options = {}) {
  const {
    extensions = null,
    refuseUpgrade = false,
    refuseManagement = false,
    exthostDispatch = () => undefined,
    exthostStarted = null,
    managementAnswer = null,
  } = options;
  const connections = [];
  const managementCalls = [];
  const managementConnections = [];
  const exthosts = [];
  let authority = "";

  const environment = () => ({
    pid: process.pid,
    connectionToken: "",
    appRoot: "/fixture/app",
    settingsPath: "/fixture/settings.json",
    logsPath: "/fixture/logs",
    extensionHostLogsPath: "/fixture/logs/exthost",
    globalStorageHome: REMOTE(authority, "/fixture/global"),
    workspaceStorageHome: REMOTE(authority, "/fixture/workspace"),
    localHistoryHome: REMOTE(authority, "/fixture/history"),
    userHome: REMOTE(authority, "/fixture/home"),
    os: "linux",
    arch: "x64",
    marks: [],
    useHostProxy: false,
    profiles: { all: [], profile: null },
  });

  // A caller answers the channels the fixture itself does not speak — the
  // `extensions` channel, for one — by returning a value, or by throwing,
  // which the fixture turns into the protocol's failure reply.
  function answer(channelName, name, body) {
    if (managementAnswer) {
      const handled = managementAnswer(channelName, name, body);
      if (handled !== undefined) return handled;
    }
    if (
      channelName === "remoteextensionsenvironment" &&
      name === "getEnvironmentData"
    )
      return environment();
    if (channelName === "remoteExtensionsScanner" && name === "scanExtensions")
      return typeof extensions === "function"
        ? extensions(authority)
        : (extensions ?? [fixtureExtension(authority)]);
    return undefined;
  }

  async function management(wire, socket) {
    const record = { socket, wire, closed: false };
    managementConnections.push(record);
    wire.onClose(() => {
      record.closed = true;
    });
    const context = deserialize(await wire.next("regular"), { position: 0 });
    managementCalls.push({ kind: "context", context });
    wire.send(Buffer.concat([serialize([200]), serialize(undefined)]));
    wire.onRegular((buffer) => {
      const { header, body } = decodeMessage(buffer);
      if (!Array.isArray(header) || header[0] !== 100) return;
      const [, id, channelName, name] = header;
      managementCalls.push({ kind: "call", channelName, name, argument: body });
      try {
        wire.send(
          Buffer.concat([
            serialize([201, id]),
            serialize(answer(channelName, name, body)),
          ]),
        );
      } catch (error) {
        wire.send(
          Buffer.concat([
            serialize([202, id]),
            serialize({
              message: String(error?.message ?? error),
              name: error?.name ?? "Error",
              stack: [String(error?.stack ?? "")],
            }),
          ]),
        );
      }
    });
  }

  async function exthost(wire, socket, request) {
    const record = {
      socket,
      wire,
      startParams: request.args ?? {},
      initData: null,
      calls: [],
      closed: false,
      rpc: null,
    };
    exthosts.push(record);
    wire.onClose(() => {
      record.closed = true;
    });
    wire.resume();
    wire.send(Buffer.from([2]));
    record.initData = JSON.parse((await wire.next("regular")).toString("utf8"));
    wire.send(Buffer.from([1]));
    const rpc = new Rpc(wire, {
      dispatch: (nid, method, args) => {
        record.calls.push({
          nid,
          name: NAME_BY_NID[nid] ?? `nid${nid}`,
          method,
          args,
        });
        return exthostDispatch({
          nid,
          name: NAME_BY_NID[nid] ?? `nid${nid}`,
          method,
          args,
          record,
        });
      },
    });
    record.rpc = rpc;
    if (exthostStarted) await exthostStarted(record);
    await rpc.call(NID.MainThreadLanguageFeatures, "$registerHoverProvider", [
      1,
      { $serialized: true, language: "fixture", scheme: "vscode-remote" },
    ]);
    await rpc.call(NID.MainThreadCommands, "$registerCommand", [
      "fixture.command",
      "fixture.language",
    ]);
  }

  async function control(wire, socket) {
    const auth = JSON.parse((await wire.next("control")).toString("utf8"));
    if (auth.type !== "auth")
      throw new Error(`fixture: unexpected control ${auth.type}`);
    wire.sendControl({
      type: "sign",
      data: "fixture",
      signedData: "fixture-signed",
    });
    const request = JSON.parse((await wire.next("control")).toString("utf8"));
    if (request.desiredConnectionType === 1) {
      if (refuseManagement) {
        wire.sendControl({ type: "error", reason: "refused by the fixture" });
        wire.dispose();
        return;
      }
      wire.sendControl({ type: "ok" });
      await management(wire, socket);
      return;
    }
    wire.sendControl({});
    wire.pause();
    await exthost(wire, socket, request);
  }

  return {
    connections,
    managementCalls,
    managementConnections,
    exthosts,
    get authority() {
      return authority;
    },
    set authority(value) {
      authority = value;
    },
    /** Records a connection the way the listener does, before its head arrives. */
    attach(socket) {
      connections.push(socket);
      socket.on("error", () => {});
    },
    /** Answers an upgrade and speaks the protocol over the socket. */
    upgrade(socket, rest = Buffer.alloc(0)) {
      if (refuseUpgrade) {
        socket.end(REFUSED_UPGRADE);
        return;
      }
      socket.write(UPGRADE_RESPONSE);
      const wire = new Wire(socket, "fixture");
      wire.feed(rest);
      control(wire, socket).catch(() => {});
    },
    destroyConnections() {
      for (const socket of connections) socket.destroy();
    },
  };
}

export async function startFixtureRuntime(options = {}) {
  const fixture = createFixtureRuntime(options);
  const server = createServer((socket) => {
    fixture.attach(socket);
    let buffer = Buffer.alloc(0);
    const onData = (chunk) => {
      buffer = buffer.length
        ? Buffer.concat([buffer, chunk])
        : Buffer.from(chunk);
      const index = buffer.indexOf("\r\n\r\n", 0, "ascii");
      if (index === -1) return;
      socket.off("data", onData);
      fixture.upgrade(socket, buffer.subarray(index + 4));
    };
    socket.on("data", onData);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  fixture.authority = authorityOf("127.0.0.1", port);

  return {
    host: "127.0.0.1",
    port,
    get authority() {
      return fixture.authority;
    },
    connections: fixture.connections,
    managementCalls: fixture.managementCalls,
    managementConnections: fixture.managementConnections,
    exthosts: fixture.exthosts,
    async close() {
      fixture.destroyConnections();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

export function createClient(address) {
  const target = parseAddress(address);
  if (!target) throw new Error(`invalid relay address: ${address}`);
  const socket = connect(target);
  socket.setNoDelay(true);
  const stream = new MessageStream(socket);
  const messages = [];
  const waiters = new Set();
  const closeWaiters = [];
  let closed = false;
  stream.onMessage((message) => {
    messages.push(message);
    for (const waiter of [...waiters]) {
      if (!waiter.predicate(message)) continue;
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    }
  });
  stream.onClose(() => {
    closed = true;
    for (const waiter of [...waiters]) {
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.reject(new Error("the connection closed"));
    }
    for (const resolve of closeWaiters.splice(0)) resolve();
  });
  return {
    stream,
    socket,
    messages,
    get closed() {
      return closed;
    },
    send: (value) => stream.send(value),
    close: () => stream.close(),
    whenClosed: () =>
      closed
        ? Promise.resolve()
        : new Promise((resolve) => closeWaiters.push(resolve)),
    waitFor(predicate, timeoutMs = 15000) {
      const seen = messages.find(predicate);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve, reject) => {
        const waiter = {
          predicate,
          resolve,
          reject,
          timer: setTimeout(() => {
            waiters.delete(waiter);
            reject(new Error("timed out waiting for a message"));
          }, timeoutMs),
        };
        waiters.add(waiter);
      });
    },
  };
}

export function connectSession(address, root) {
  const client = createClient(address);
  client.send({
    jsonrpc: "2.0",
    id: 1,
    method: "ttyx/session",
    params: { root },
  });
  return {
    client,
    session: client
      .waitFor((message) => message.id === 1)
      .then((message) => {
        if (message.error)
          throw new Error(message.error.message ?? "session rejected");
        return message.result;
      }),
  };
}

export function connectFacade(address, root) {
  const client = createClient(address);
  client.send({
    jsonrpc: "2.0",
    id: 0,
    method: "ttyx/pair",
    params: { root },
  });
  return {
    client,
    paired: client
      .waitFor((message) => message.id === 0)
      .then((message) => {
        if (message.error)
          throw new Error(message.error.message ?? "pairing rejected");
        return message.result;
      }),
  };
}

export function folderUri(runtime, root) {
  return `vscode-remote://${runtime.authority}${root}`;
}

export async function startRelayFixture(
  t,
  { settings, relayOptions = {}, runtimeOptions = {} } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "ttyx-relay-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const userDataDir = join(root, "data");
  await mkdir(userDataDir, { recursive: true });
  if (settings !== undefined) {
    await mkdir(join(userDataDir, "User"), { recursive: true });
    await writeFile(join(userDataDir, "User", "settings.json"), settings);
  }
  const workspace = join(root, "workspace");
  await mkdir(workspace, { recursive: true });
  const runtime = await startFixtureRuntime(runtimeOptions);
  t.after(() => runtime.close());
  const logs = [];
  const relay = await startRelay({
    host: "127.0.0.1",
    port: 0,
    runtime: { host: runtime.host, port: runtime.port },
    userDataDir,
    log: (message) => logs.push(String(message)),
    pairTimeoutMs: 5000,
    timeouts: {
      connect: 2000,
      handshake: 2000,
      ready: 5000,
      initialized: 5000,
      startup: 5000,
      provider: 5000,
    },
    ...relayOptions,
  });
  t.after(() => relay.close());
  return { root, userDataDir, workspace, runtime, relay, logs };
}
