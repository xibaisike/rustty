import { NID, type Rpc } from "@ttyx/vscode-protocol";
import { describe, expect, it } from "vitest";
import { createEditorServices } from "../src/services/editor/index.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import {
  createUnsupportedPolicy,
  UnsupportedCallError,
} from "../src/services/unsupported.js";
import { FakeEditorPort, fileUri } from "./support/fake-editor-port.js";

const uri = fileUri("/workspace/notes.txt");

/** A host that records the pushes the services make instead of sending them. */
function stubRpc(): Rpc {
  return {
    call: () => Promise.resolve(undefined),
  } as unknown as Rpc;
}

function setup() {
  const port = new FakeEditorPort();
  port.addDocument({ uri, text: "one\ntwo", versionId: 3 });
  port.addEditor("editor-1", uri);
  const services = createEditorServices({ port, rpc: stubRpc() });
  return { port, services };
}

/** A workspace edit the extension host sends, as the runtime sends it. */
function workspaceEdit(edits: readonly unknown[]): Record<string, unknown> {
  return { edits };
}

/** A workspace edit as the runtime sends it: a serializable value. */
function serializableWorkspaceEdit(
  edits: readonly unknown[],
): Record<string, unknown> {
  return { value: { edits } };
}

describe("the bulk edit service", () => {
  it("applies the text edits of a workspace edit to the documents they name", async () => {
    const { services, port } = setup();
    await services.sync();

    const applied =
      await services.handlers.MainThreadBulkEdits.$tryApplyWorkspaceEdit(
        "$tryApplyWorkspaceEdit",
        [
          workspaceEdit([
            {
              resource: uri,
              versionId: 3,
              textEdit: {
                range: {
                  startLineNumber: 1,
                  startColumn: 4,
                  endLineNumber: 1,
                  endColumn: 4,
                },
                text: "!",
              },
            },
          ]),
          undefined,
          false,
          undefined,
          undefined,
        ],
        undefined,
      );

    expect(applied).toBe(true);
    expect(port.textOf(uri)).toBe("one!\ntwo");
    expect(port.versionOf(uri)).toBe(4);
  });

  it("applies the text edits of a serializable workspace edit", async () => {
    const { services, port } = setup();
    await services.sync();

    const applied =
      await services.handlers.MainThreadBulkEdits.$tryApplyWorkspaceEdit(
        "$tryApplyWorkspaceEdit",
        [
          serializableWorkspaceEdit([
            {
              resource: uri,
              versionId: 3,
              textEdit: {
                range: {
                  startLineNumber: 1,
                  startColumn: 4,
                  endLineNumber: 1,
                  endColumn: 4,
                },
                text: "!",
              },
            },
          ]),
          undefined,
          false,
          undefined,
          undefined,
        ],
        undefined,
      );

    expect(applied).toBe(true);
    expect(port.textOf(uri)).toBe("one!\ntwo");
  });

  it("opens a document no editor shows and edits it", async () => {
    const { services, port } = setup();
    await services.sync();
    const other = fileUri("/workspace/other.txt");

    const applied =
      await services.handlers.MainThreadBulkEdits.$tryApplyWorkspaceEdit(
        "$tryApplyWorkspaceEdit",
        [
          workspaceEdit([
            {
              resource: other,
              textEdit: {
                range: {
                  startLineNumber: 1,
                  startColumn: 1,
                  endLineNumber: 1,
                  endColumn: 1,
                },
                text: "hello",
              },
            },
          ]),
          undefined,
          false,
          undefined,
          undefined,
        ],
        undefined,
      );

    expect(applied).toBe(true);
    expect(port.textOf(other)).toBe("hello");
  });

  it("answers false when the document is not the version the edit names", async () => {
    const { services, port } = setup();
    await services.sync();

    const applied =
      await services.handlers.MainThreadBulkEdits.$tryApplyWorkspaceEdit(
        "$tryApplyWorkspaceEdit",
        [
          workspaceEdit([
            {
              resource: uri,
              versionId: 99,
              textEdit: {
                range: {
                  startLineNumber: 1,
                  startColumn: 1,
                  endLineNumber: 1,
                  endColumn: 1,
                },
                text: "x",
              },
            },
          ]),
          undefined,
          false,
          undefined,
          undefined,
        ],
        undefined,
      );

    expect(applied).toBe(false);
    expect(port.textOf(uri)).toBe("one\ntwo");
  });

  it("applies the text edits of a call that also carries a file operation", async () => {
    const { services, port } = setup();
    await services.sync();
    const created = fileUri("/workspace/created.txt");

    const applied =
      await services.handlers.MainThreadBulkEdits.$tryApplyWorkspaceEdit(
        "$tryApplyWorkspaceEdit",
        [
          workspaceEdit([
            {
              oldResource: undefined,
              newResource: created,
              options: { overwrite: true },
            },
            {
              resource: uri,
              versionId: 3,
              textEdit: {
                range: {
                  startLineNumber: 2,
                  startColumn: 1,
                  endLineNumber: 2,
                  endColumn: 1,
                },
                text: "three\n",
              },
            },
          ]),
          undefined,
          false,
          undefined,
          undefined,
        ],
        undefined,
      );

    expect(applied).toBe(true);
    expect(port.textOf(uri)).toBe("one\nthree\ntwo");
    expect(port.textOf(created)).toBe("");
  });

  it("leaves the edit sequence to the unsupported policy", () => {
    const registry = new ServiceRegistry();
    const calls = new UnimplementedCalls();
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );
    const services = createEditorServices({
      port: new FakeEditorPort(),
      rpc: stubRpc(),
    });
    registry.implement(
      "MainThreadBulkEdits",
      services.handlers.MainThreadBulkEdits,
    );

    expect(() =>
      dispatch(NID.MainThreadBulkEdits, "$tryApplyWorkspaceEditSequence", [[]]),
    ).toThrow(UnsupportedCallError);
    expect(
      calls.unsupported().map((call) => `${call.service}.${call.method}`),
    ).toEqual(["MainThreadBulkEdits.$tryApplyWorkspaceEditSequence"]);
  });
});
