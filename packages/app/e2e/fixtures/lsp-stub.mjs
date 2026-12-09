#!/usr/bin/env node
// Deterministic language server for the LSP end-to-end spec (task 8.1).
//
// Speaks LSP over stdio with Content-Length framing, exactly like a real CLI
// language server, but from canned data so the spec asserts the whole client
// path (server spawn -> WS bridge -> kit client -> monaco) without depending
// on rust-analyzer's indexing time or a machine-specific toolchain:
//
//   - answers `initialize` with incremental sync, completion, hover,
//     definition, and documentSymbol capabilities;
//   - publishes one error diagnostic as soon as a document opens;
//   - answers `documentSymbol` / `completion` / `hover` from canned data;
//   - answers `definition` with scripted locations: line 1 of main.rs jumps
//     within the file, anything else jumps into `src/target.rs`;
//   - records its pid in argv[2] so the spec can prove the ttyd bridge killed
//     and reaped the child when the editor (and thus the socket) closed.
//
// Usage: node lsp-stub.mjs <pid-file>

import { writeFileSync } from "node:fs";

const pidFile = process.argv[2];
if (!pidFile) {
  process.stderr.write("lsp-stub: missing pid file argument\n");
  process.exit(2);
}
writeFileSync(pidFile, String(process.pid), "utf-8");
// A little stderr proves the bridge's bounded tail capture never disturbed
// the protocol stream.
process.stderr.write("lsp-stub: ready\n");

let buffer = Buffer.alloc(0);

function send(message) {
  const body = JSON.stringify(message);
  process.stdout.write(
    `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
  );
}

function respond(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

function respondError(id, code, message) {
  send({ jsonrpc: "2.0", id, error: { code, message } });
}

function notify(method, params) {
  send({ jsonrpc: "2.0", method, params });
}

/** The error the fixture file carries (line 2, `missing_symbol`). */
function diagnostics(uri) {
  return [
    {
      range: {
        start: { line: 1, character: 21 },
        end: { line: 1, character: 35 },
      },
      severity: 1,
      code: "E0425",
      source: "lsp-stub",
      message: "stub: cannot find `missing_symbol` in this scope",
    },
  ];
}

function documentSymbols() {
  return [
    {
      name: "main",
      detail: "fn()",
      kind: 12,
      range: {
        start: { line: 0, character: 0 },
        end: { line: 2, character: 1 },
      },
      selectionRange: {
        start: { line: 0, character: 3 },
        end: { line: 0, character: 7 },
      },
    },
  ];
}

function handle(message) {
  const id = message.id;
  switch (message.method) {
    case "initialize":
      respond(id, {
        capabilities: {
          textDocumentSync: 2,
          completionProvider: { triggerCharacters: ["."] },
          hoverProvider: true,
          definitionProvider: true,
          documentSymbolProvider: true,
        },
        serverInfo: { name: "lsp-stub", version: "1.0.0" },
      });
      return;
    case "initialized":
    case "textDocument/didChange":
    case "textDocument/didSave":
    case "textDocument/didClose":
      return;
    case "textDocument/didOpen": {
      const uri = message.params?.textDocument?.uri ?? "";
      notify("textDocument/publishDiagnostics", {
        uri,
        diagnostics: diagnostics(uri),
      });
      return;
    }
    case "textDocument/documentSymbol":
      respond(id, documentSymbols());
      return;
    case "textDocument/completion":
      respond(id, {
        isIncomplete: false,
        items: [
          { label: "stubCompletion", kind: 15, detail: "from lsp-stub" },
        ],
      });
      return;
    case "textDocument/hover":
      respond(id, {
        contents: { kind: "markdown", value: "**stub hover**" },
      });
      return;
    case "textDocument/definition": {
      const uri = message.params?.textDocument?.uri ?? "";
      const line = message.params?.position?.line ?? 0;
      if (uri.endsWith("/importer.ts")) {
        // The first import's specifier resolves into src/target.ts, onto
        // `target_fn` (line 1, column 17 in 1-based editor coordinates);
        // the second specifier ("./missing") has no target.
        if (line === 0) {
          respond(id, {
            uri: uri.replace(/importer\.ts$/, "target.ts"),
            range: {
              start: { line: 0, character: 16 },
              end: { line: 0, character: 25 },
            },
          });
          return;
        }
        respond(id, null);
        return;
      }
      if (!uri.endsWith("/main.rs")) {
        respond(id, null);
        return;
      }
      if (line === 0) {
        // Same-file: `main` resolves to the closing brace on line 3.
        respond(id, {
          uri,
          range: {
            start: { line: 2, character: 0 },
            end: { line: 2, character: 1 },
          },
        });
        return;
      }
      // Cross-file: `missing_symbol` resolves into the second marked file,
      // onto `target_fn` (line 1, column 8 in 1-based editor coordinates).
      respond(id, {
        uri: uri.replace(/main\.rs$/, "target.rs"),
        range: {
          start: { line: 0, character: 7 },
          end: { line: 0, character: 16 },
        },
      });
      return;
    }
    case "shutdown":
      respond(id, null);
      return;
    case "exit":
      process.exit(0);
      return;
    default:
      if (id !== undefined) {
        respondError(id, -32601, `unhandled method ${message.method}`);
      }
  }
}

process.stdin.on("data", (chunk) => {
  buffer = Buffer.concat([buffer, chunk]);
  for (;;) {
    const headerEnd = buffer.indexOf("\r\n\r\n");
    if (headerEnd === -1) return;
    const header = buffer.subarray(0, headerEnd).toString("ascii");
    const match = /Content-Length:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.subarray(headerEnd + 4);
      continue;
    }
    const bodyStart = headerEnd + 4;
    const length = Number(match[1]);
    if (buffer.length < bodyStart + length) return;
    const body = buffer
      .subarray(bodyStart, bodyStart + length)
      .toString("utf-8");
    buffer = buffer.subarray(bodyStart + length);
    let message;
    try {
      message = JSON.parse(body);
    } catch {
      continue;
    }
    try {
      handle(message);
    } catch (error) {
      process.stderr.write(`lsp-stub: handler error ${error}\n`);
    }
  }
});

process.stdin.on("end", () => process.exit(0));
for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, () => process.exit(0));
}
