import type {
  RemoteUri,
  Rpc,
  TextPosition,
  TextRange,
} from "@ttyx/vscode-protocol";
import { asObject, NID } from "@ttyx/vscode-protocol";
import { decodePath, isDocumentPath, remoteUri } from "./uri.js";

export interface MirrorDocument {
  path: string;
  uri: RemoteUri;
  languageId: string;
  versionId: number;
  text: string;
  editorId: number;
}

export interface ContentChange {
  range?: TextRange;
  text?: string;
}

interface ModelChange {
  range: {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
  };
  rangeOffset: number;
  rangeLength: number;
  text: string;
}

export interface Mirror {
  paths(): string[];
  has(path: string): boolean;
  languageIdOf(path: string): string | undefined;
  textOf(path: string): string | undefined;
  open(document: {
    uri?: unknown;
    languageId?: unknown;
    version?: unknown;
    text?: unknown;
  }): Promise<boolean>;
  change(document: {
    uri?: unknown;
    version?: unknown;
    contentChanges?: unknown;
  }): Promise<boolean>;
  close(document: { uri?: unknown }): Promise<boolean>;
  dispose(): Promise<void>;
}

function splitLines(text: string): { eol: string; lines: string[] } {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  return { eol, lines: text.split(eol) };
}

function fullRange(text: string): TextRange {
  const lines = text.split("\n");
  return {
    start: { line: 0, character: 0 },
    end: { line: lines.length - 1, character: lines[lines.length - 1].length },
  };
}

function offsetAt(text: string, position: TextPosition): number {
  let offset = 0;
  for (let line = 0; line < position.line; line++) {
    const index = text.indexOf("\n", offset);
    if (index === -1) return text.length;
    offset = index + 1;
  }
  return Math.min(offset + position.character, text.length);
}

function isPosition(value: unknown): value is TextPosition {
  return (
    !!value &&
    typeof (value as TextPosition).line === "number" &&
    typeof (value as TextPosition).character === "number"
  );
}

// Mirrors the editor's unsaved content into the extension host. Nothing is ever
// written to disk: the extension host only sees the model it is given.
export function createMirror({
  rpc,
  authority,
  timeoutMs = 20000,
  log = () => {},
}: {
  rpc: Rpc;
  authority: string;
  timeoutMs?: number;
  log?: (message: string) => void;
}): Mirror {
  const documents = new Map<string, MirrorDocument>();
  let nextEditorId = 1;

  function entryFor(value: unknown): MirrorDocument | null {
    const path = decodePath(value);
    if (!isDocumentPath(path)) return null;
    return documents.get(path) ?? null;
  }

  async function remove(entry: MirrorDocument): Promise<void> {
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

  async function add(
    path: string,
    {
      languageId,
      version,
      text,
    }: { languageId: string; version: number; text: string },
  ): Promise<MirrorDocument> {
    const uri = remoteUri(authority, path);
    const { eol, lines } = splitLines(text);
    const editorId = nextEditorId++;
    const entry: MirrorDocument = {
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

  async function applyChanges(
    entry: MirrorDocument,
    contentChanges: unknown[],
  ): Promise<ModelChange[]> {
    const changes: ModelChange[] = [];
    for (const change of contentChanges) {
      const record = asObject(change);
      const range = record?.range as TextRange | undefined;
      const resolved =
        range && isPosition(range.start) && isPosition(range.end)
          ? range
          : fullRange(entry.text);
      const start = offsetAt(entry.text, resolved.start);
      const end = offsetAt(entry.text, resolved.end);
      const text = typeof record?.text === "string" ? record.text : "";
      changes.push({
        range: {
          startLineNumber: resolved.start.line + 1,
          startColumn: resolved.start.character + 1,
          endLineNumber: resolved.end.line + 1,
          endColumn: resolved.end.character + 1,
        },
        rangeOffset: start,
        rangeLength: end - start,
        text,
      });
      entry.text = entry.text.slice(0, start) + text + entry.text.slice(end);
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
          existing.versionId = version as number;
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
        version: Number.isInteger(version) ? (version as number) : 1,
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
      if (Number.isInteger(version)) entry.versionId = version as number;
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
          log(
            `VS Code relay: closing ${entry.path} failed: ${(error as Error)?.message}`,
          );
        }
      }
    },
  };
}
