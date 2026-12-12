import assert from "node:assert/strict";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";

import {
  connectFacade,
  connectSession,
  folderUri,
  startRelayFixture,
  waitFor,
} from "./relay-support.mjs";

const missing = async (path) => {
  try {
    await access(path);
    return false;
  } catch {
    return true;
  }
};

test("open, change and close are mirrored into the extension host and nothing is written to disk", async (t) => {
  const fixture = await startRelayFixture(t);
  const root = fixture.workspace;
  const existing = join(root, "existing.rs");
  const unsaved = join(root, "unsaved.rs");
  await writeFile(existing, "one\ntwo\n");

  const session = connectSession(fixture.relay.address, root);
  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await session.session;
  await facade.paired;
  const exthost = await waitFor(() => fixture.runtime.exthosts[0], {
    message: "an extension host connection",
  });
  const deltas = () =>
    exthost.calls.filter(
      (call) => call.method === "$acceptDocumentsAndEditorsDelta",
    );
  const changes = () =>
    exthost.calls.filter((call) => call.method === "$acceptModelChanged");

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: {
        uri: `file://${existing}`,
        languageId: "fixture",
        version: 1,
        text: "one\ntwo\n",
      },
    },
  });

  const added = await waitFor(() => deltas()[0], {
    message: "the document delta",
  });
  assert.equal(added.name, "ExtHostDocumentsAndEditors");
  const document = added.args[0].addedDocuments[0];
  assert.equal(document.uri.scheme, "vscode-remote");
  assert.equal(document.uri.authority, fixture.runtime.authority);
  assert.equal(document.uri.path, existing);
  assert.equal(document.uri.$mid, 1);
  assert.equal(document.languageId, "fixture");
  assert.equal(document.versionId, 1);
  assert.equal(document.isDirty, false);
  assert.equal(document.EOL, "\n");
  assert.deepEqual(document.lines, ["one", "two", ""]);
  const editor = added.args[0].addedEditors[0];
  assert.equal(editor.documentUri.path, existing);
  assert.equal(added.args[0].newActiveEditor, editor.id);

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: {
      textDocument: { uri: `file://${existing}`, version: 2 },
      contentChanges: [
        {
          range: {
            start: { line: 0, character: 0 },
            end: { line: 0, character: 3 },
          },
          text: "ONE",
        },
      ],
    },
  });

  const ranged = await waitFor(() => changes()[0], {
    message: "the ranged model change",
  });
  assert.equal(ranged.name, "ExtHostDocuments");
  assert.equal(ranged.args[0].path, existing);
  assert.deepEqual(ranged.args[1].changes, [
    {
      range: {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 4,
      },
      rangeOffset: 0,
      rangeLength: 3,
      text: "ONE",
    },
  ]);
  assert.equal(ranged.args[1].versionId, 2);
  assert.equal(ranged.args[1].isUndoing, false);
  assert.equal(ranged.args[1].isRedoing, false);
  assert.equal(ranged.args[2], true);

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: {
      textDocument: { uri: `file://${existing}`, version: 3 },
      contentChanges: [{ text: "edited\n" }],
    },
  });

  const full = await waitFor(() => changes()[1], {
    message: "the full model change",
  });
  assert.deepEqual(full.args[1].changes, [
    {
      range: {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 3,
        endColumn: 1,
      },
      rangeOffset: 0,
      rangeLength: 8,
      text: "edited\n",
    },
  ]);
  assert.equal(full.args[1].versionId, 3);

  const record = [...fixture.relay.sessions][0];
  assert.equal(record.session.mirror.textOf(existing), "edited\n");
  assert.equal(await readFile(existing, "utf8"), "one\ntwo\n");

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didOpen",
    params: {
      textDocument: {
        uri: `file://${unsaved}`,
        languageId: "fixture",
        version: 1,
        text: "never saved\n",
      },
    },
  });

  const second = await waitFor(() => deltas()[1], {
    message: "the second document delta",
  });
  assert.equal(second.args[0].addedDocuments[0].uri.path, unsaved);
  assert.deepEqual(second.args[0].addedDocuments[0].lines, ["never saved", ""]);
  assert.equal(await missing(unsaved), true);

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didClose",
    params: { textDocument: { uri: `file://${unsaved}` } },
  });

  const removed = await waitFor(() => deltas()[2], {
    message: "the removal delta",
  });
  assert.deepEqual(
    removed.args[0].removedDocuments.map((uri) => uri.path),
    [unsaved],
  );
  assert.deepEqual(removed.args[0].removedEditors, [
    second.args[0].addedEditors[0].id,
  ]);
  assert.equal(record.session.mirror.has(unsaved), false);
  assert.equal(await missing(unsaved), true);
  assert.equal(await readFile(existing, "utf8"), "one\ntwo\n");

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});

test("a notification for an unknown document mirrors nothing", async (t) => {
  const fixture = await startRelayFixture(t);
  const root = fixture.workspace;
  const session = connectSession(fixture.relay.address, root);
  const facade = connectFacade(
    fixture.relay.address,
    folderUri(fixture.runtime, root),
  );
  await session.session;
  await facade.paired;
  const exthost = await waitFor(() => fixture.runtime.exthosts[0], {
    message: "an extension host connection",
  });

  session.client.send({
    jsonrpc: "2.0",
    method: "textDocument/didChange",
    params: {
      textDocument: { uri: `file://${join(root, "ghost.rs")}`, version: 2 },
      contentChanges: [{ text: "nothing" }],
    },
  });
  const forwarded = await facade.client.waitFor(
    (message) => message.method === "textDocument/didChange",
  );
  assert.equal(forwarded.params.textDocument.version, 2);
  assert.equal(
    exthost.calls.filter((call) => call.method === "$acceptModelChanged")
      .length,
    0,
  );

  session.client.close();
  facade.client.close();
  await session.client.whenClosed();
});
