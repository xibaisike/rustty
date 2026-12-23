import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { createEditorServices, type UriComponents } from "@ttyx/extension-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEditorPort } from "../../../extensionHost/editorPort";
import { editorRegistry } from "../../../extensionHost/editorRegistry";
import { documentUri } from "../../../extensionHost/workspaceUri";
import {
  latestMountedEditor,
  mountFakeMonaco,
  resetKitMonacoCapture,
} from "../../../testkit/kitMonaco";
import * as fileApi from "../../../utils/fileApi";
import { FileEditor } from "../FileEditor";

vi.mock(
  "@ttyx/ui-kit/monaco",
  async () => await import("../../../testkit/kitMonaco"),
);
vi.mock("../../../lsp/lspSessionManager", () => ({
  lspSessionManager: {
    acquire: vi.fn(),
    workspacePathForUri: vi.fn(),
    subscribeSessions: () => () => {},
    isStoppedForDocument: () => false,
  },
}));

/** The workspace folder the extension host was initialized with. */
const root: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace",
  query: "",
  fragment: "",
};

/** The header the extension inserts at the top of the file. */
const HEADER = "// header\n";

describe("a workspace edit an extension applies", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    mountFakeMonaco();
    editorRegistry.__resetForTests();
  });

  afterEach(() => {
    cleanup();
    resetKitMonacoCapture();
    editorRegistry.__resetForTests();
  });

  it("lands in the file editor's buffer, marks it unsaved and is savable", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    const save = vi.spyOn(fileApi, "saveFileText").mockResolvedValue({
      path: "src/main.rs",
      size: 21,
      mtime: "",
      etag: "v2",
    });

    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    // The kit editor mounted, so the file editor registered it with the
    // extension host's editor registry.
    await waitFor(() => expect(latestMountedEditor()).not.toBeNull());

    const services = createEditorServices({
      port: createEditorPort({
        registry: editorRegistry,
        root,
        dock: { open: vi.fn(), show: vi.fn(), hide: vi.fn() },
      }),
      rpc: {
        call: () => Promise.resolve(undefined),
      } as unknown as Parameters<typeof createEditorServices>[0]["rpc"],
    });
    await services.sync();

    const mounted = latestMountedEditor();
    if (!mounted) throw new Error("the editor never mounted");
    const resource = documentUri(root, "src/main.rs");

    // The call the runtime sends: the workspace edit as a serializable value,
    // then the refactoring flag and the two undo stops.
    const applied =
      await services.handlers.MainThreadBulkEdits.$tryApplyWorkspaceEdit(
        "$tryApplyWorkspaceEdit",
        [
          {
            value: {
              edits: [
                {
                  resource,
                  versionId: mounted.model.getVersionId(),
                  textEdit: {
                    range: {
                      startLineNumber: 1,
                      startColumn: 1,
                      endLineNumber: 1,
                      endColumn: 1,
                    },
                    text: HEADER,
                  },
                },
              ],
            },
          },
          undefined,
          false,
          true,
          false,
        ],
        undefined,
      );

    expect(applied).toBe(true);
    // The edit is in the buffer the user sees.
    expect(mounted.model.getValue()).toBe(`${HEADER}fn main() {}`);
    // The header marks the buffer unsaved and the save action opens up.
    await waitFor(() =>
      expect(
        screen.getByRole("img", { name: "Unsaved changes" }),
      ).not.toBeNull(),
    );
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(false);

    // Saving writes the extension's edit, not the file as it was loaded.
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(save).toHaveBeenCalled());
    const [, savedPath, content, etag] = save.mock.calls[0];
    expect(savedPath).toBe("src/main.rs");
    expect(content).toBe(`${HEADER}fn main() {}`);
    expect(etag).toBe("v1");
  });
});
