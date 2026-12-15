import { createRequire } from "node:module";
import { createServer } from "node:net";
import {
  COMMANDS_EXECUTE_METHOD,
  STATUS_BAR_ACTIVATE_METHOD,
} from "./main-thread.js";
import { OUTPUT_CLEAR_METHOD } from "./output-channels.js";
import { startSession } from "./session.js";
import {
  TREE_VIEW_ACTIVATE_METHOD,
  TREE_VIEW_GET_CHILDREN_METHOD,
  TREE_VIEW_SET_CHECKBOX_METHOD,
  TREE_VIEW_SET_EXPANDED_METHOD,
  TREE_VIEW_SET_SELECTION_METHOD,
  TREE_VIEW_SET_VISIBLE_METHOD,
} from "./tree-views.js";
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
const INTERNAL_ERROR = -32603;
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "::1"]);

/** What the editor reports back about a tree view it shows, by method. */
const TREE_VIEW_STATE_METHODS = Object.freeze({
  [TREE_VIEW_SET_EXPANDED_METHOD]: (mainThread, params) =>
    mainThread.treeViews.setExpanded(
      params.viewId,
      params.handle,
      params.expanded,
    ),
  [TREE_VIEW_SET_SELECTION_METHOD]: (mainThread, params) =>
    mainThread.treeViews.setSelection(
      params.viewId,
      params.selectedHandles,
      params.focusedHandle,
    ),
  [TREE_VIEW_SET_VISIBLE_METHOD]: (mainThread, params) =>
    mainThread.treeViews.setVisible(params.viewId, params.visible),
  [TREE_VIEW_SET_CHECKBOX_METHOD]: (mainThread, params) =>
    mainThread.treeViews.setCheckboxState(params.viewId, params.updates),
});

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
    // A status item activation runs its command in the exthost; it is relay
    // traffic, never forwarded to the language facade.
    if (
      frame?.method === STATUS_BAR_ACTIVATE_METHOD &&
      frame.id === undefined
    ) {
      await record.session.mainThread.activateStatusBar(frame.params?.command);
      return;
    }
    // So is executing a command the extensions registered; this one answers.
    if (frame?.method === COMMANDS_EXECUTE_METHOD && frame.id !== undefined) {
      const { id } = frame;
      try {
        const result = await record.session.mainThread.executeCommand(
          frame.params?.id,
          frame.params?.arguments,
        );
        if (record.ended) return;
        record.stream.send({ jsonrpc: "2.0", id, result: result ?? null });
      } catch (error) {
        if (record.ended) return;
        record.stream.send({
          jsonrpc: "2.0",
          id,
          error: {
            code: INTERNAL_ERROR,
            message: bound(error?.message ?? error),
          },
        });
      }
      return;
    }
    // A tree view pulls its items from the exthost, and answers on its own id.
    if (
      frame?.method === TREE_VIEW_GET_CHILDREN_METHOD &&
      frame.id !== undefined
    ) {
      const { id } = frame;
      try {
        const result = await record.session.mainThread.treeViews.getChildren(
          frame.params?.viewId,
          frame.params?.handles,
        );
        if (record.ended) return;
        record.stream.send({ jsonrpc: "2.0", id, result });
      } catch (error) {
        if (record.ended) return;
        record.stream.send({
          jsonrpc: "2.0",
          id,
          error: {
            code: INTERNAL_ERROR,
            message: bound(error?.message ?? error),
          },
        });
      }
      return;
    }
    // A tree item was activated, or the editor reported what it shows. A view
    // the exthost no longer knows is its own business, never the session's.
    if (frame?.method === TREE_VIEW_ACTIVATE_METHOD && frame.id === undefined) {
      try {
        await record.session.mainThread.activateTreeItem(frame.params?.command);
      } catch (error) {
        log(
          `VS Code relay: ${frame.method} failed: ${error?.message ?? error}`,
        );
      }
      return;
    }
    const reportTreeState = TREE_VIEW_STATE_METHODS[frame?.method];
    if (reportTreeState && frame.id === undefined) {
      try {
        await reportTreeState(record.session.mainThread, frame.params ?? {});
      } catch (error) {
        log(
          `VS Code relay: ${frame.method} failed: ${error?.message ?? error}`,
        );
      }
      return;
    }
    // The user cleared an output channel: the relay drops what it retained.
    if (frame?.method === OUTPUT_CLEAR_METHOD && frame.id === undefined) {
      record.session.mainThread.outputChannels.clearChannel(frame.params?.id);
      return;
    }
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

  function pushToEditor(record, frame) {
    if (record.ended) return;
    if (!record.answered) {
      record.fromFacade.push(frame);
      return;
    }
    record.stream.send(frame);
  }

  function onFacadeFrame(record, frame) {
    pushToEditor(record, frame);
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
      notify: (method, params) =>
        pushToEditor(record, { jsonrpc: "2.0", method, params }),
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
