import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

export const facade = {
  activate: require("../src/activate.mts"),
  convert: require("../src/convert.mts"),
  diagnostics: require("../src/diagnostics.mts"),
  documents: require("../src/documents.mts"),
  framing: require("../../../common/framing.js"),
  pairing: require("../../../common/pairing.js"),
  server: require("../src/server.mts"),
  session: require("../src/session.mts"),
};

export const CLIENT_URI = "file:///tmp/crate/src/lib.rs";
export const REMOTE_URI = "vscode-remote://127.0.0.1:8080/tmp/crate/src/lib.rs";

export function fakeUri(value) {
  const url = new URL(value);
  return {
    toString: () => value,
    scheme: url.protocol.replace(/:$/, ""),
    path: url.pathname,
  };
}

export function position(line, character) {
  return { line, character };
}

export function range(startLine, startCharacter, endLine, endCharacter) {
  return {
    start: position(startLine, startCharacter),
    end: position(endLine, endCharacter),
  };
}

export function fakeVscode({
  folders = [],
  documents = [],
  diagnostics = [],
  executeCommand = async () => undefined,
} = {}) {
  const diagnosticListeners = new Set();
  const channels = [];
  return {
    Uri: { parse: fakeUri },
    workspace: { workspaceFolders: folders, textDocuments: documents },
    languages: {
      getDiagnostics: () => diagnostics,
      onDidChangeDiagnostics: (listener) => {
        diagnosticListeners.add(listener);
        return { dispose: () => diagnosticListeners.delete(listener) };
      },
    },
    commands: { executeCommand },
    window: {
      createOutputChannel(name) {
        const channel = {
          name,
          lines: [],
          appendLine: (line) => channel.lines.push(line),
          dispose() {},
        };
        channels.push(channel);
        return channel;
      },
    },
    emitDiagnostics(uris) {
      for (const listener of [...diagnosticListeners]) listener({ uris });
    },
    diagnosticListenerCount: () => diagnosticListeners.size,
    outputChannels: () => channels,
  };
}

export async function waitFor(predicate, timeout = 5000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("condition was never met");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
