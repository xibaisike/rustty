import assert from "node:assert/strict";
import test from "node:test";

import {
  CLIENT_URI,
  facade,
  fakeUri,
  fakeVscode,
  REMOTE_URI,
  range,
} from "./facade-support.mjs";

const { createDiagnosticsBridge } = facade.diagnostics;
const { createDocumentRegistry } = facade.documents;

function setup({ diagnostics = [] } = {}) {
  const published = [];
  const vscode = fakeVscode({
    documents: [{ uri: fakeUri(REMOTE_URI) }],
    diagnostics,
  });
  const documents = createDocumentRegistry(vscode);
  documents.open(CLIENT_URI);
  const bridge = createDiagnosticsBridge({
    vscode,
    documents,
    publish: (message) => published.push(message),
  });
  return { published, vscode, documents, bridge };
}

test("a new diagnostic is published for the open document", () => {
  const { published, vscode } = setup({
    diagnostics: [
      {
        range: range(1, 7, 1, 10),
        message: "mismatched types",
        severity: 0,
        source: "rust-analyzer",
      },
    ],
  });

  vscode.emitDiagnostics([fakeUri(REMOTE_URI)]);

  assert.deepEqual(published, [
    {
      jsonrpc: "2.0",
      method: "textDocument/publishDiagnostics",
      params: {
        uri: CLIENT_URI,
        diagnostics: [
          {
            range: {
              start: { line: 1, character: 7 },
              end: { line: 1, character: 10 },
            },
            message: "mismatched types",
            severity: 1,
            source: "rust-analyzer",
          },
        ],
      },
    },
  ]);
});

test("severity and related information survive the conversion", () => {
  const { published, vscode } = setup({
    diagnostics: [
      {
        range: range(2, 0, 2, 5),
        message: "unused variable",
        severity: 2,
        code: 42,
        tags: [1],
        relatedInformation: [
          {
            location: {
              uri: fakeUri(
                "vscode-remote://127.0.0.1:8080/tmp/crate/src/main.rs",
              ),
              range: range(4, 8, 4, 11),
            },
            message: "first declared here",
          },
        ],
      },
    ],
  });

  vscode.emitDiagnostics([fakeUri(REMOTE_URI)]);

  assert.deepEqual(published[0].params.diagnostics, [
    {
      range: {
        start: { line: 2, character: 0 },
        end: { line: 2, character: 5 },
      },
      message: "unused variable",
      severity: 3,
      code: 42,
      tags: [1],
      relatedInformation: [
        {
          location: {
            uri: "vscode-remote://127.0.0.1:8080/tmp/crate/src/main.rs",
            range: {
              start: { line: 4, character: 8 },
              end: { line: 4, character: 11 },
            },
          },
          message: "first declared here",
        },
      ],
    },
  ]);
});

test("an emptied diagnostic set is published to clear the document", () => {
  const diagnostics = [
    { range: range(0, 0, 0, 1), message: "first", severity: 1 },
  ];
  const { published, vscode } = setup({ diagnostics });

  vscode.emitDiagnostics([fakeUri(REMOTE_URI)]);
  assert.equal(published.length, 1);
  assert.equal(published[0].params.diagnostics.length, 1);

  diagnostics.length = 0;
  vscode.emitDiagnostics([fakeUri(REMOTE_URI)]);

  assert.equal(published.length, 2);
  assert.deepEqual(published[1], {
    jsonrpc: "2.0",
    method: "textDocument/publishDiagnostics",
    params: { uri: CLIENT_URI, diagnostics: [] },
  });
});

test("opening a document publishes the diagnostics already reported", () => {
  const { published, bridge } = setup({
    diagnostics: [{ range: range(0, 0, 0, 1), message: "known", severity: 3 }],
  });

  bridge.publishFor(CLIENT_URI);

  assert.deepEqual(published[0].params, {
    uri: CLIENT_URI,
    diagnostics: [
      {
        range: {
          start: { line: 0, character: 0 },
          end: { line: 0, character: 1 },
        },
        message: "known",
        severity: 4,
      },
    ],
  });
});

test("diagnostics for a document that is not open are not published", () => {
  const { published, vscode } = setup({
    diagnostics: [
      { range: range(0, 0, 0, 1), message: "elsewhere", severity: 0 },
    ],
  });

  vscode.emitDiagnostics([
    fakeUri("vscode-remote://127.0.0.1:8080/tmp/crate/src/other.rs"),
  ]);

  assert.deepEqual(published, []);
});

test("a closed document stops receiving diagnostics", () => {
  const { published, vscode, documents, bridge } = setup({
    diagnostics: [{ range: range(0, 0, 0, 1), message: "known", severity: 0 }],
  });

  documents.close(CLIENT_URI);
  vscode.emitDiagnostics([fakeUri(REMOTE_URI)]);
  assert.deepEqual(published, []);

  bridge.dispose();
  assert.equal(vscode.diagnosticListenerCount(), 0);
});
