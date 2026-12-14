import { createRequire } from "node:module";
import { createServer } from "node:net";

import { startSession } from "./session.js";
import {
  authorityOf,
  decodePath,
  isDocumentPath,
  samePath,
  trimTrailingSlash,
} from "./uri.js";

const require = createRequire(import.meta.url);
const {
  MessageStream,
} = require("../../extensions/ttyx-language-facade/framing.js");

export const SESSION_METHOD = "ttyx/session";
export const PAIR_METHOD = "ttyx/pair";
export const EXIT_METHOD = "ttyx/exit";

const MAX_REASON = 4096;
const INVALID_PARAMS = -32602;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1"]);

function bound(reason) {
  return String(reason ?? "").slice(0, MAX_REASON);
}

// The editor sends a filesystem path, the facade sends the workspace folder URI
// it sees in the extension host. Both name the same directory.
function rootPath(value) {
  if (typeof value !== "string" || value === "") return null;
  const path = value.startsWith("/") ? value : decodePath(value);
  return isDocumentPath(path) ? trimTrailingSlash(path) : null;
}

async function mirrorFrame(mirror, frame) {
  if (!frame || typeof frame.method !== "string" || frame.id !== undefined)
    return;
  const params = frame.params ?? {};
  switch (frame.method) {
    case "textDocument/didOpen": {
      const document = params.textDocument ?? {};
      await mirror.open({
        uri: document.uri,
        languageId: document.languageId,
        version: document.version,
        text: document.text,
      });
      return;
    }
    case "textDocument/didChange": {
      const document = params.textDocument ?? {};
      await mirror.change({
        uri: document.uri,
        version: document.version,
        contentChanges: params.contentChanges,
      });
      return;
    }
    case "textDocument/didClose":
      await mirror.close({ uri: params.textDocument?.uri });
      return;
    // Everything else is relayed untouched; nothing is ever written to disk.
    default:
      return;
  }
}

export async function startRelay({
  host,
  port,
  runtime,
  userDataDir,
  log = () => {},
  pairTimeoutMs = 30000,
  timeouts = {},
}) {
  if (!LOOPBACK_HOSTS.has(host))
    throw new Error(`the relay binds loopback addresses only: ${host}`);

  const sessions = new Set();
  const sockets = new Set();
  let relayAddress = "";

  function finish(stream, reason) {
    if (stream.closed) return;
    if (reason)
      stream.send({
        jsonrpc: "2.0",
        method: EXIT_METHOD,
        params: { reason: bound(reason) },
      });
    if (!stream.socket.destroyed) stream.socket.end();
  }

  function reject(stream, id, message) {
    if (id !== undefined && id !== null)
      stream.send({
        jsonrpc: "2.0",
        id,
        error: { code: INVALID_PARAMS, message },
      });
    if (!stream.socket.destroyed) stream.socket.end();
  }

  function end(record, reason) {
    if (record.ended) return;
    record.ended = true;
    sessions.delete(record);
    clearTimeout(record.pairTimer);
    record.releasePair();
    if (record.session) {
      try {
        record.session.dispose();
      } catch (error) {
        log(`VS Code relay: disposing the session failed: ${error?.message}`);
      }
    }
    finish(record.stream, reason);
    if (record.facade) finish(record.facade, null);
  }

  function settle(record) {
    if (record.answered || record.ended) return;
    if (!record.session || !record.facade) return;
    record.answered = true;
    clearTimeout(record.pairTimer);
    record.stream.send({
      jsonrpc: "2.0",
      id: record.id,
      result: { root: record.root, folder: record.session.folderUri },
    });
    for (const frame of record.fromFacade.splice(0)) record.stream.send(frame);
    record.releasePair();
  }

  async function handleClientFrame(record, frame) {
    if (record.ended) return;
    await record.ready;
    if (record.ended || !record.session) return;
    // ttyx answers `ready` as soon as it reaches the relay, so the editor
    // speaks before the facade has paired; those frames are held, in order.
    await record.paired;
    if (record.ended || !record.facade) return;
    await mirrorFrame(record.session.mirror, frame);
    record.facade.send(frame);
  }

  function onClientFrame(record, frame) {
    record.chain = record.chain
      .then(() => handleClientFrame(record, frame))
      .catch((error) => end(record, error?.message ?? String(error)));
  }

  function onFacadeFrame(record, frame) {
    if (record.ended) return;
    if (!record.answered) {
      record.fromFacade.push(frame);
      return;
    }
    record.stream.send(frame);
  }

  function claimSession(stream, message) {
    const root = rootPath(message?.params?.root);
    if (!root) {
      reject(stream, message?.id, "the session root must be an absolute path");
      return;
    }
    const record = {
      id: message.id,
      root,
      stream,
      session: null,
      facade: null,
      answered: false,
      ended: false,
      fromFacade: [],
      chain: Promise.resolve(),
      ready: null,
      paired: null,
      releasePair: () => {},
      pairTimer: setTimeout(
        () => end(record, "no language facade paired with this workspace"),
        pairTimeoutMs,
      ),
    };
    record.paired = new Promise((resolve) => {
      record.releasePair = resolve;
    });
    sessions.add(record);
    stream.onMessage((frame) => onClientFrame(record, frame));
    stream.onClose(() => end(record, "the editor closed the session"));

    const starting = startSession({
      root,
      runtime,
      userDataDir,
      relayAddress,
      log,
      timeouts,
    });
    record.ready = starting.then(() => undefined);
    record.ready.catch(() => {});
    starting
      .then((session) => {
        if (record.ended) {
          session.dispose();
          return;
        }
        record.session = session;
        session.closed.then((reason) => end(record, reason));
        settle(record);
      })
      .catch((error) => end(record, error?.message ?? String(error)));
  }

  function claimFacade(stream, message) {
    const root = rootPath(message?.params?.root);
    const record = root
      ? [...sessions].find(
          (candidate) => !candidate.facade && samePath(candidate.root, root),
        )
      : undefined;
    if (!record) {
      reject(
        stream,
        message?.id,
        "no session is waiting for this workspace root",
      );
      return;
    }
    record.facade = stream;
    stream.send({
      jsonrpc: "2.0",
      id: message.id,
      result: { root: record.root },
    });
    stream.onMessage((frame) => onFacadeFrame(record, frame));
    stream.onClose(() => end(record, "the language facade disconnected"));
    settle(record);
  }

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});
    const stream = new MessageStream(socket);
    let claimed = false;
    stream.onMessage((message) => {
      if (claimed) return;
      claimed = true;
      stream.onMessage(null);
      if (message?.method === PAIR_METHOD) {
        claimFacade(stream, message);
        return;
      }
      if (message?.method === SESSION_METHOD) {
        claimSession(stream, message);
        return;
      }
      reject(
        stream,
        message?.id,
        `unsupported first frame: ${message?.method ?? "none"}`,
      );
    });
  });

  await new Promise((resolveListening, rejectListening) => {
    server.once("error", rejectListening);
    server.listen(port, host, () => {
      server.removeListener("error", rejectListening);
      resolveListening();
    });
  });
  const listener = server.address();
  relayAddress = authorityOf(host, listener.port);

  return {
    host,
    port: listener.port,
    address: relayAddress,
    sessions,
    async close() {
      for (const record of [...sessions])
        end(record, "the relay is shutting down");
      for (const socket of sockets) socket.destroy();
      await new Promise((resolveClosed) => server.close(() => resolveClosed()));
    },
  };
}
