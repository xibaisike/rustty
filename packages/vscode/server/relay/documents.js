import { NID } from "./nids.js";
import { decodePath, isDocumentPath, remoteUri } from "./uri.js";

function splitLines(text) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return { eol, lines: text.split(eol) };
}

function fullRange(text) {
  const lines = text.split("\n");
  return {
    start: { line: 0, character: 0 },
    end: { line: lines.length - 1, character: lines[lines.length - 1].length },
  };
}

function offsetAt(text, position) {
  let offset = 0;
  for (let line = 0; line < position.line; line++) {
    const index = text.indexOf("\n", offset);
    if (index === -1) return text.length;
    offset = index + 1;
  }
  return Math.min(offset + position.character, text.length);
}

function isPosition(value) {
  return (
    !!value &&
    typeof value.line === "number" &&
    typeof value.character === "number"
  );
}

// Mirrors the editor's unsaved content into the extension host. Nothing is ever
// written to disk: the extension host only sees the model it is given.
export function createMirror({
  rpc,
  authority,
  timeoutMs = 20000,
  log = () => {},
}) {
  const documents = new Map();
  let nextEditorId = 1;

  function entryFor(value) {
    const path = decodePath(value);
    if (!isDocumentPath(path)) return null;
    return documents.get(path) ?? null;
  }

  async function remove(entry) {
    documents.delete(entry.path);
    await rpc.call(
      NID.ExtHostDocumentsAndEditors,
      "$acceptDocumentsAndEditorsDelta",
      [
        {
          removedDocuments: [entry.uri],
          removedEditors: [entry.editorId],
        },
      ],
      { timeoutMs },
    );
  }

  async function add(path, { languageId, version, text }) {
    const uri = remoteUri(authority, path);
    const { eol, lines } = splitLines(text);
    const editorId = nextEditorId++;
    const entry = {
      path,
      uri,
      languageId,
      versionId: version,
      text,
      editorId,
    };
    documents.set(path, entry);
    await rpc.call(
      NID.ExtHostDocumentsAndEditors,
      "$acceptDocumentsAndEditorsDelta",
      [
        {
          addedDocuments: [
            {
              uri,
              lines,
              EOL: eol,
              versionId: entry.versionId,
              languageId,
              isDirty: false,
              encoding: "utf8",
            },
          ],
          addedEditors: [
            {
              id: editorId,
              documentUri: uri,
              selections: [],
              options: {},
              visibleRanges: [],
              editorPosition: 1,
            },
          ],
          newActiveEditor: editorId,
        },
      ],
      { timeoutMs },
    );
    return entry;
  }

  async function applyChanges(entry, contentChanges) {
    const changes = [];
    for (const change of contentChanges) {
      const range =
        change?.range &&
        isPosition(change.range.start) &&
        isPosition(change.range.end)
          ? change.range
          : fullRange(entry.text);
      const start = offsetAt(entry.text, range.start);
      const end = offsetAt(entry.text, range.end);
      changes.push({
        range: {
          startLineNumber: range.start.line + 1,
          startColumn: range.start.character + 1,
          endLineNumber: range.end.line + 1,
          endColumn: range.end.character + 1,
        },
        rangeOffset: start,
        rangeLength: end - start,
        text: typeof change?.text === "string" ? change.text : "",
      });
      entry.text =
        entry.text.slice(0, start) +
        (typeof change?.text === "string" ? change.text : "") +
        entry.text.slice(end);
    }
    return changes;
  }

  return {
    paths: () => [...documents.keys()],
    has: (path) => documents.has(path),
    languageIdOf: (path) => documents.get(path)?.languageId,
    textOf: (path) => documents.get(path)?.text,

    async open({ uri, languageId, version, text }) {
      const path = decodePath(uri);
      if (!isDocumentPath(path)) return false;
      const existing = documents.get(path);
      if (existing) {
        if (existing.languageId === languageId) {
          const changes = await applyChanges(existing, [{ text }]);
          existing.versionId = version;
          await rpc.call(
            NID.ExtHostDocuments,
            "$acceptModelChanged",
            [
              existing.uri,
              {
                changes,
                versionId: existing.versionId,
                isUndoing: false,
                isRedoing: false,
              },
              true,
            ],
            { timeoutMs },
          );
          return true;
        }
        await remove(existing);
      }
      await add(path, {
        languageId: typeof languageId === "string" ? languageId : "plaintext",
        version: Number.isInteger(version) ? version : 1,
        text: typeof text === "string" ? text : "",
      });
      return true;
    },

    async change({ uri, version, contentChanges }) {
      const entry = entryFor(uri);
      if (!entry) return false;
      const changes = await applyChanges(
        entry,
        Array.isArray(contentChanges) ? contentChanges : [],
      );
      if (Number.isInteger(version)) entry.versionId = version;
      await rpc.call(
        NID.ExtHostDocuments,
        "$acceptModelChanged",
        [
          entry.uri,
          {
            changes,
            versionId: entry.versionId,
            isUndoing: false,
            isRedoing: false,
          },
          true,
        ],
        { timeoutMs },
      );
      return true;
    },

    async close({ uri }) {
      const entry = entryFor(uri);
      if (!entry) return false;
      await remove(entry);
      return true;
    },

    async dispose() {
      for (const entry of [...documents.values()]) {
        try {
          await remove(entry);
        } catch (error) {
          log(`VS Code relay: closing ${entry.path} failed: ${error?.message}`);
        }
      }
    },
  };
}
