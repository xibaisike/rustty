import { decodeUtf8, NID, type Rpc } from "@ttyx/vscode-protocol";
import { describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import { createEditorServices } from "../src/services/editor/index.js";
import type { EditorSelection } from "../src/services/editor/port.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import {
  createUnsupportedPolicy,
  UnsupportedCallError,
} from "../src/services/unsupported.js";
import {
  connectHost,
  type DecodedRequest,
  decodeRequest,
  type Frame,
  REPLY_OK_JSON,
  REQUEST,
} from "./support/extension-host-peer.js";
import { FakeEditorPort, fileUri } from "./support/fake-editor-port.js";

interface Push {
  nid: number;
  method: string;
  args: unknown;
}

const uri = fileUri("/workspace/notes.txt");

/** A host that records the pushes the services make instead of sending them. */
function stubRpc(): { rpc: Rpc; pushes: Push[] } {
  const pushes: Push[] = [];
  const rpc = {
    call: (nid: number, method: string, args: unknown) => {
      pushes.push({ nid, method, args });
      return Promise.resolve(undefined);
    },
  } as unknown as Rpc;
  return { rpc, pushes };
}

const pushesOf = (pushes: Push[], method: string): Push[] =>
  pushes.filter((push) => push.method === method);

function setup() {
  const port = new FakeEditorPort();
  port.addDocument({ uri, text: "one\ntwo", versionId: 3 });
  port.addEditor("editor-1", uri);
  port.activeEditorId = "editor-1";
  const { rpc, pushes } = stubRpc();
  const services = createEditorServices({ port, rpc });
  return { port, pushes, services };
}

async function waitFor<T>(
  read: () => T | undefined,
  timeoutMs = 1000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for a frame");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

describe("editor services", () => {
  it("reports the editor's documents and editors once", async () => {
    const { services, pushes } = setup();

    await services.sync();
    await services.sync();

    const deltas = pushesOf(pushes, "$acceptDocumentsAndEditorsDelta");
    expect(deltas).toHaveLength(1);
    expect(deltas[0]).toMatchObject({
      nid: NID.ExtHostDocumentsAndEditors,
      method: "$acceptDocumentsAndEditorsDelta",
    });
    expect(deltas[0].args).toEqual([
      {
        addedDocuments: [
          {
            uri,
            lines: ["one", "two"],
            EOL: "\n",
            versionId: 3,
            languageId: "plaintext",
            isDirty: false,
            encoding: "utf8",
            isReadonly: false,
          },
        ],
        addedEditors: [
          {
            id: "editor-1",
            documentUri: uri,
            selections: [],
            options: {},
            visibleRanges: [],
            editorPosition: 1,
          },
        ],
        newActiveEditor: "editor-1",
      },
    ]);
  });

  it("activates the extensions a document's language declares before it announces the document", async () => {
    const port = new FakeEditorPort();
    const { rpc, pushes } = stubRpc();
    const services = createEditorServices({ port, rpc });
    const other = fileUri("/workspace/other.ts");
    port.addDocument({ uri, text: "one", languageId: "plaintext" });
    port.addDocument({ uri: other, text: "two", languageId: "typescript" });

    await services.sync();
    port.addDocument({ uri: fileUri("/workspace/second.txt"), text: "three" });
    port.addDocument({ uri: fileUri("/workspace/third.ts"), text: "four" });
    await services.sync();

    const activations = pushesOf(pushes, "$activateByEvent");
    expect(activations.map((push) => push.args)).toEqual([
      ["onLanguage:plaintext"],
      ["onLanguage:typescript"],
    ]);
    // The extensions a language declares activate before the document that
    // names it reaches them, so one that subscribes while it activates sees
    // the document open.
    expect(pushes.indexOf(activations[0])).toBeLessThan(
      pushes.indexOf(pushesOf(pushes, "$acceptDocumentsAndEditorsDelta")[0]),
    );
  });

  it("reports a document the extension host opens before it answers", async () => {
    const port = new FakeEditorPort();
    const { rpc, pushes } = stubRpc();
    const services = createEditorServices({ port, rpc });

    const opened = await services.handlers.MainThreadDocuments.$tryOpenDocument(
      "$tryOpenDocument",
      [uri, { encoding: "utf8" }],
      undefined,
    );

    expect(opened).toEqual(uri);
    expect(pushes.map((push) => push.method)).toEqual([
      "$activateByEvent",
      "$acceptDocumentsAndEditorsDelta",
    ]);
  });

  it("reflects an extension's edit in the editor's content and in the extension's view of it", async () => {
    const { services, port, pushes } = setup();
    await services.sync();
    pushes.length = 0;

    const applied =
      await services.handlers.MainThreadTextEditors.$tryApplyEdits(
        "$tryApplyEdits",
        [
          "editor-1",
          3,
          [
            {
              range: {
                startLineNumber: 1,
                startColumn: 4,
                endLineNumber: 1,
                endColumn: 4,
              },
              text: "!",
            },
          ],
          {},
        ],
        undefined,
      );

    expect(applied).toBe(true);
    expect(port.textOf(uri)).toBe("one!\ntwo");
    expect(port.versionOf(uri)).toBe(4);
    expect(pushesOf(pushes, "$acceptModelChanged")).toEqual([
      {
        nid: NID.ExtHostDocuments,
        method: "$acceptModelChanged",
        args: [
          uri,
          {
            changes: [
              {
                range: {
                  startLineNumber: 1,
                  startColumn: 4,
                  endLineNumber: 1,
                  endColumn: 4,
                },
                rangeOffset: 3,
                rangeLength: 0,
                text: "!",
              },
            ],
            eol: "\n",
            versionId: 4,
            isUndoing: false,
            isRedoing: false,
          },
          true,
        ],
      },
    ]);
  });

  it("answers an edit against a stale document version with false", async () => {
    const { services, port, pushes } = setup();
    await services.sync();
    pushes.length = 0;

    const applied =
      await services.handlers.MainThreadTextEditors.$tryApplyEdits(
        "$tryApplyEdits",
        [
          "editor-1",
          99,
          [
            {
              range: {
                startLineNumber: 1,
                startColumn: 1,
                endLineNumber: 1,
                endColumn: 1,
              },
              text: "x",
            },
          ],
          {},
        ],
        undefined,
      );

    expect(applied).toBe(false);
    expect(port.textOf(uri)).toBe("one\ntwo");
    expect(pushes).toEqual([]);
  });

  it("reports the selections and visible ranges the editor changes", async () => {
    const { services, port, pushes } = setup();
    await services.sync();
    pushes.length = 0;
    const selection: EditorSelection = {
      selectionStartLineNumber: 1,
      selectionStartColumn: 1,
      positionLineNumber: 2,
      positionColumn: 3,
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 2,
      endColumn: 3,
    };

    port.userSelect("editor-1", [selection]);
    await services.sync();

    expect(pushes).toEqual([
      {
        nid: NID.ExtHostEditors,
        method: "$acceptEditorPropertiesChanged",
        args: [
          "editor-1",
          { selections: { selections: [selection], source: null } },
        ],
      },
    ]);
  });

  it("sets the selections the extension host asks for, ordered as ranges", async () => {
    const { services, port } = setup();

    await services.handlers.MainThreadTextEditors.$trySetSelections(
      "$trySetSelections",
      [
        "editor-1",
        [
          {
            selectionStartLineNumber: 2,
            selectionStartColumn: 3,
            positionLineNumber: 1,
            positionColumn: 2,
          },
        ],
      ],
      undefined,
    );

    expect(port.state().editors[0].selections).toEqual([
      {
        selectionStartLineNumber: 2,
        selectionStartColumn: 3,
        positionLineNumber: 1,
        positionColumn: 2,
        startLineNumber: 1,
        startColumn: 2,
        endLineNumber: 2,
        endColumn: 3,
      },
    ]);
  });

  it("reveals a range the extension host asks for", async () => {
    const { services, port } = setup();
    const range = {
      startLineNumber: 2,
      startColumn: 1,
      endLineNumber: 2,
      endColumn: 4,
    };

    await services.handlers.MainThreadTextEditors.$tryRevealRange(
      "$tryRevealRange",
      ["editor-1", range, 1],
      undefined,
    );

    expect(port.revealed).toEqual([{ id: "editor-1", range, revealType: 1 }]);
  });

  it("reports a save the extension host asks for", async () => {
    const { services, pushes } = setup();
    await services.sync();
    pushes.length = 0;

    const saved = await services.handlers.MainThreadDocuments.$trySaveDocument(
      "$trySaveDocument",
      [uri],
      undefined,
    );

    expect(saved).toBe(true);
    expect(
      pushesOf(pushes, "$acceptModelSaved").map((push) => push.args),
    ).toEqual([[uri]]);
  });

  it("decorates with the options the decoration type was registered with", async () => {
    const { services, port } = setup();
    const editors = services.handlers.MainThreadTextEditors;

    editors.$registerTextEditorDecorationType(
      "$registerTextEditorDecorationType",
      [{ value: "ttyx.fixture" }, "type-1", { backgroundColor: "red" }],
      undefined,
    );
    editors.$trySetDecorations(
      "$trySetDecorations",
      [
        "editor-1",
        "type-1",
        [
          {
            range: {
              startLineNumber: 1,
              startColumn: 1,
              endLineNumber: 1,
              endColumn: 4,
            },
          },
        ],
      ],
      undefined,
    );

    expect(port.decorationTypes.get("type-1")).toEqual({
      backgroundColor: "red",
    });
    expect(port.decorations.get("editor-1:type-1")?.options).toEqual({
      backgroundColor: "red",
    });

    editors.$trySetDecorationsFast(
      "$trySetDecorationsFast",
      ["editor-1", "type-1", [1, 2, 3, 4]],
      undefined,
    );

    expect(port.decorations.get("editor-1:type-1")?.ranges).toEqual([
      {
        range: {
          startLineNumber: 1,
          startColumn: 2,
          endLineNumber: 3,
          endColumn: 4,
        },
      },
    ]);

    editors.$removeTextEditorDecorationType(
      "$removeTextEditorDecorationType",
      ["type-1"],
      undefined,
    );

    expect(port.decorationTypes.has("type-1")).toBe(false);
  });

  it("leaves the calls it does not implement to the unsupported policy", () => {
    const registry = new ServiceRegistry();
    const calls = new UnimplementedCalls();
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );
    const { rpc } = stubRpc();
    const services = createEditorServices({ port: new FakeEditorPort(), rpc });
    registry.implement(
      "MainThreadDocuments",
      services.handlers.MainThreadDocuments,
    );
    registry.implement(
      "MainThreadTextEditors",
      services.handlers.MainThreadTextEditors,
    );

    expect(() =>
      dispatch(NID.MainThreadDocuments, "$tryCreateDocument", [{}]),
    ).toThrow(UnsupportedCallError);
    expect(() =>
      dispatch(NID.MainThreadTextEditors, "$tryInsertSnippet", [
        "editor-1",
        1,
        "snippet",
        [],
        {},
      ]),
    ).toThrow(UnsupportedCallError);
    expect(
      calls.unsupported().map((call) => `${call.service}.${call.method}`),
    ).toEqual([
      "MainThreadDocuments.$tryCreateDocument",
      "MainThreadTextEditors.$tryInsertSnippet",
    ]);
  });

  it("answers over the call protocol, reporting the document before the reply", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    const port = new FakeEditorPort();
    const rpc = createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    );
    const services = createEditorServices({ port, rpc });
    registry.implement(
      "MainThreadDocuments",
      services.handlers.MainThreadDocuments,
    );
    registry.implement(
      "MainThreadTextEditors",
      services.handlers.MainThreadTextEditors,
    );

    const pushes: DecodedRequest[] = [];
    const replies: Frame[] = [];
    let running = true;
    void (async () => {
      while (running) {
        let frame: Frame;
        try {
          frame = await peer.nextFrame(20);
        } catch {
          continue;
        }
        if (frame.type === REQUEST) {
          pushes.push(decodeRequest(frame));
          peer.replyEmpty(frame.requestId);
        } else {
          replies.push(frame);
        }
      }
    })();

    const requestId = peer.request(
      NID.MainThreadDocuments,
      "$tryOpenDocument",
      [uri, undefined],
    );
    const reply = await waitFor(() =>
      replies.find(
        (frame) =>
          frame.requestId === requestId && frame.type === REPLY_OK_JSON,
      ),
    );
    running = false;

    expect(pushes.map((push) => push.method)).toEqual([
      "$activateByEvent",
      "$acceptDocumentsAndEditorsDelta",
    ]);
    expect(JSON.parse(decodeUtf8(reply.body, 4))).toEqual(uri);
  });
});
