import assert from "node:assert/strict";
import test from "node:test";

import { facade, fakeUri, REMOTE_URI, range } from "./facade-support.mjs";

const {
  convertCompletion,
  convertDefinition,
  convertDiagnostic,
  convertDocumentSymbols,
  convertFormatting,
  convertHover,
  convertReferences,
  convertSignatureHelp,
} = facade.convert;

test("hover joins markdown contents and keeps the first range", () => {
  const result = convertHover([
    {
      range: range(1, 7, 1, 10),
      contents: [
        { value: "```rust\npub fn add(a: i32, b: i32) -> i32\n```" },
        { value: "Adds two numbers." },
      ],
    },
  ]);

  assert.deepEqual(result, {
    contents: {
      kind: "markdown",
      value:
        "```rust\npub fn add(a: i32, b: i32) -> i32\n```\n\nAdds two numbers.",
    },
    range: {
      start: { line: 1, character: 7 },
      end: { line: 1, character: 10 },
    },
  });
});

test("hover keeps plain string contents", () => {
  assert.deepEqual(convertHover([{ contents: ["a plain note"] }]), {
    contents: { kind: "markdown", value: "a plain note" },
  });
});

test("empty provider results convert to empty LSP payloads", () => {
  assert.equal(convertHover(undefined), null);
  assert.equal(convertHover([]), null);
  assert.equal(convertHover([{ contents: [] }]), null);
  assert.deepEqual(convertCompletion(undefined), {
    isIncomplete: false,
    items: [],
  });
  assert.equal(convertSignatureHelp(undefined), null);
  assert.deepEqual(convertDefinition(undefined), []);
  assert.deepEqual(convertReferences(undefined), []);
  assert.deepEqual(convertDocumentSymbols(undefined), []);
  assert.deepEqual(convertFormatting(undefined), []);
});

test("completion converts kinds, documentation, and text edits", () => {
  const result = convertCompletion({
    isIncomplete: true,
    items: [
      {
        label: "add",
        kind: 1,
        detail: "fn(i32, i32) -> i32",
        documentation: { value: "**Adds** two numbers." },
        sortText: "0000",
        filterText: "add",
        preselect: true,
        commitCharacters: ["(", "."],
        insertText: "add",
        textEdit: { range: range(1, 7, 1, 10), newText: "add" },
        additionalTextEdits: [
          { range: range(0, 0, 0, 0), newText: "use crate::add;\n" },
        ],
        tags: [1],
        command: {
          title: "Trigger",
          command: "editor.action.triggerSuggest",
          arguments: [],
        },
      },
    ],
  });

  assert.deepEqual(result, {
    isIncomplete: true,
    items: [
      {
        label: "add",
        kind: 2,
        detail: "fn(i32, i32) -> i32",
        documentation: { kind: "markdown", value: "**Adds** two numbers." },
        sortText: "0000",
        filterText: "add",
        preselect: true,
        commitCharacters: ["(", "."],
        insertText: "add",
        textEdit: {
          range: {
            start: { line: 1, character: 7 },
            end: { line: 1, character: 10 },
          },
          newText: "add",
        },
        additionalTextEdits: [
          {
            range: {
              start: { line: 0, character: 0 },
              end: { line: 0, character: 0 },
            },
            newText: "use crate::add;\n",
          },
        ],
        tags: [1],
        command: {
          title: "Trigger",
          command: "editor.action.triggerSuggest",
          arguments: [],
        },
      },
    ],
  });
});

test("a snippet completion reports a snippet insert text format", () => {
  const result = convertCompletion({
    isIncomplete: false,
    items: [
      {
        label: "main",
        kind: 14,
        insertText: { value: "fn main() {\n\t$0\n}" },
        range: range(2, 0, 2, 4),
      },
    ],
  });

  assert.deepEqual(result, {
    isIncomplete: false,
    items: [
      {
        label: "main",
        kind: 15,
        insertText: "fn main() {\n\t$0\n}",
        insertTextFormat: 2,
        range: {
          start: { line: 2, character: 0 },
          end: { line: 2, character: 4 },
        },
      },
    ],
  });
});

test("an inserting and replacing completion range becomes an insert replace edit", () => {
  const result = convertCompletion({
    items: [
      {
        label: "let",
        kind: 13,
        insertText: "let ",
        range: {
          inserting: range(1, 0, 1, 3),
          replacing: range(1, 0, 1, 8),
        },
      },
    ],
  });

  assert.deepEqual(result.items[0].textEdit, {
    newText: "let ",
    insert: {
      start: { line: 1, character: 0 },
      end: { line: 1, character: 3 },
    },
    replace: {
      start: { line: 1, character: 0 },
      end: { line: 1, character: 8 },
    },
  });
  assert.equal(result.items[0].kind, 14);
});

test("a plain string documentation stays a string", () => {
  const result = convertCompletion({
    items: [{ label: "x", kind: 0, documentation: "just text" }],
  });

  assert.equal(result.items[0].documentation, "just text");
  assert.equal(result.items[0].kind, 1);
});

test("signature help converts signatures, parameters, and active indices", () => {
  const result = convertSignatureHelp({
    activeSignature: 0,
    activeParameter: 1,
    signatures: [
      {
        label: "add(a: i32, b: i32)",
        documentation: { value: "Adds two numbers." },
        parameters: [
          { label: "a: i32", documentation: "left operand" },
          { label: [10, 17], documentation: { value: "right operand" } },
        ],
        activeParameter: 1,
      },
    ],
  });

  assert.deepEqual(result, {
    signatures: [
      {
        label: "add(a: i32, b: i32)",
        documentation: { kind: "markdown", value: "Adds two numbers." },
        parameters: [
          { label: "a: i32", documentation: "left operand" },
          {
            label: [10, 17],
            documentation: { kind: "markdown", value: "right operand" },
          },
        ],
        activeParameter: 1,
      },
    ],
    activeSignature: 0,
    activeParameter: 1,
  });
});

test("definition converts both locations and location links", () => {
  const result = convertDefinition([
    {
      uri: fakeUri(REMOTE_URI),
      range: range(1, 3, 1, 6),
    },
    {
      targetUri: fakeUri(`${REMOTE_URI.replace("lib.rs", "main.rs")}`),
      targetRange: range(4, 0, 6, 1),
      targetSelectionRange: range(4, 3, 4, 6),
      originSelectionRange: range(1, 7, 1, 10),
    },
  ]);

  assert.deepEqual(result, [
    {
      uri: REMOTE_URI,
      range: {
        start: { line: 1, character: 3 },
        end: { line: 1, character: 6 },
      },
    },
    {
      targetUri: "vscode-remote://127.0.0.1:8080/tmp/crate/src/main.rs",
      targetRange: {
        start: { line: 4, character: 0 },
        end: { line: 6, character: 1 },
      },
      targetSelectionRange: {
        start: { line: 4, character: 3 },
        end: { line: 4, character: 6 },
      },
      originSelectionRange: {
        start: { line: 1, character: 7 },
        end: { line: 1, character: 10 },
      },
    },
  ]);
});

test("references convert to locations", () => {
  const result = convertReferences([
    { uri: fakeUri(REMOTE_URI), range: range(1, 3, 1, 6) },
    { uri: fakeUri(REMOTE_URI), range: range(9, 4, 9, 7) },
  ]);

  assert.deepEqual(result, [
    {
      uri: REMOTE_URI,
      range: {
        start: { line: 1, character: 3 },
        end: { line: 1, character: 6 },
      },
    },
    {
      uri: REMOTE_URI,
      range: {
        start: { line: 9, character: 4 },
        end: { line: 9, character: 7 },
      },
    },
  ]);
});

test("document symbols convert to a hierarchy with LSP kinds", () => {
  const result = convertDocumentSymbols([
    {
      name: "add",
      kind: 11,
      detail: "fn(i32, i32) -> i32",
      containerName: "",
      location: { uri: fakeUri(REMOTE_URI), range: range(1, 0, 3, 1) },
      range: range(1, 0, 3, 1),
      selectionRange: range(1, 3, 1, 6),
      children: [
        {
          name: "a",
          kind: 12,
          location: { uri: fakeUri(REMOTE_URI), range: range(1, 7, 1, 8) },
          range: range(1, 7, 1, 8),
          selectionRange: range(1, 7, 1, 8),
        },
      ],
    },
  ]);

  assert.deepEqual(result, [
    {
      name: "add",
      kind: 12,
      detail: "fn(i32, i32) -> i32",
      range: {
        start: { line: 1, character: 0 },
        end: { line: 3, character: 1 },
      },
      selectionRange: {
        start: { line: 1, character: 3 },
        end: { line: 1, character: 6 },
      },
      children: [
        {
          name: "a",
          kind: 13,
          range: {
            start: { line: 1, character: 7 },
            end: { line: 1, character: 8 },
          },
          selectionRange: {
            start: { line: 1, character: 7 },
            end: { line: 1, character: 8 },
          },
        },
      ],
    },
  ]);
});

test("a document symbol without a selection range reuses its range", () => {
  const result = convertDocumentSymbols([
    { name: "crate", kind: 1, range: range(0, 0, 4, 0) },
  ]);

  assert.deepEqual(result[0].selectionRange, result[0].range);
  assert.equal(result[0].kind, 2);
});

test("formatting converts to text edits", () => {
  const result = convertFormatting([
    { range: range(0, 0, 0, 4), newText: "    " },
    { range: range(1, 0, 1, 2), newText: "\t" },
  ]);

  assert.deepEqual(result, [
    {
      range: {
        start: { line: 0, character: 0 },
        end: { line: 0, character: 4 },
      },
      newText: "    ",
    },
    {
      range: {
        start: { line: 1, character: 0 },
        end: { line: 1, character: 2 },
      },
      newText: "\t",
    },
  ]);
});

test("diagnostics convert severity, code, tags, and related information", () => {
  const result = convertDiagnostic({
    range: range(1, 7, 1, 10),
    message: "mismatched types",
    severity: 0,
    source: "rust-analyzer",
    code: { value: "E0308", target: fakeUri(REMOTE_URI) },
    tags: [1],
    relatedInformation: [
      {
        location: {
          uri: fakeUri("vscode-remote://127.0.0.1:8080/tmp/crate/src/main.rs"),
          range: range(4, 8, 4, 11),
        },
        message: "expected i32, found &str",
      },
    ],
  });

  assert.deepEqual(result, {
    range: {
      start: { line: 1, character: 7 },
      end: { line: 1, character: 10 },
    },
    message: "mismatched types",
    severity: 1,
    source: "rust-analyzer",
    code: "E0308",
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
        message: "expected i32, found &str",
      },
    ],
  });
});

test("a diagnostic without a range is dropped", () => {
  assert.equal(convertDiagnostic({ message: "no range" }), undefined);
});
