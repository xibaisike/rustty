import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openFile } from "../../../dock/fileActions";
import {
  __resetRevealIntentForTests,
  consumePendingReveal,
  requestReveal,
} from "../../../files/revealIntent";
import { FakeBinding, FakeHandle } from "../../../lsp/__tests__/testSupport";
import type { LspDocumentSymbol } from "../../../lsp/kitTypes";
import type { LspSessionRequest } from "../../../lsp/sessionManager";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../../models/LspCatalogModel";
import { projectsApi } from "../../../projects/ProjectsController";
import { __resetProjectsForTests } from "../../../projects/projectsStore";
import {
  __resetLspEnablementForTests,
  setLspEnabled,
} from "../../../settings/lspEnablement";
import {
  latestCodeEditorProps,
  resetKitMonacoCapture,
} from "../../../testkit/kitMonaco";
import * as fileApi from "../../../utils/fileApi";
import type { LspServer } from "../../../utils/lspApi";
import * as userSettingsApi from "../../../utils/vscodeUserSettings";
import { VSCODE_USER_SETTINGS_PATH } from "../../../utils/vscodeUserSettings";
import { FileEditor } from "../FileEditor";

const { acquireMock, resolveUriMock } = vi.hoisted(() => ({
  acquireMock: vi.fn(),
  resolveUriMock: vi.fn(),
}));

vi.mock(
  "@ttyx/ui-kit/monaco",
  async () => await import("../../../testkit/kitMonaco"),
);
vi.mock("../../../dock/fileActions", () => ({ openFile: vi.fn() }));
vi.mock("../../../lsp/lspSessionManager", () => ({
  lspSessionManager: {
    acquire: acquireMock,
    workspacePathForUri: resolveUriMock,
    // The stopped state has its own hook tests; nothing here is stopped.
    subscribeSessions: () => () => {},
    isStoppedForDocument: () => false,
  },
}));

describe("FileEditor", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __resetLspCatalogForTests();
    __resetLspEnablementForTests();
    __resetRevealIntentForTests();
    localStorage.clear();
    __resetProjectsForTests();
  });
  afterEach(() => {
    resetKitMonacoCapture();
    cleanup();
    __resetProjectsForTests();
  });

  it("loads text and renders the editor toolbar", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    render(<FileEditor path="src/main.rs" />);
    // The document arrives as crumbs — workspace root, folders, file name last —
    // painted by the kit surface's header rather than an app toolbar.
    expect(await screen.findByText("main.rs")).not.toBeNull();
    expect(
      (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
        .disabled,
    ).toBe(true);
    // The kit surface receives the loaded content and monaco language id.
    expect(latestCodeEditorProps()?.value).toBe("fn main() {}");
    expect(latestCodeEditorProps()?.language).toBe("rust");
    expect(latestCodeEditorProps()?.path).toBe("src/main.rs");
    expect(latestCodeEditorProps()?.dirty).toBe(false);
  });

  it("opens a breadcrumb pick with the app's file action by default", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    vi.mocked(openFile).mockClear();
    render(<FileEditor path="src/main.rs" />);

    fireEvent.click(await screen.findByRole("button", { name: "main.rs" }));
    expect(openFile).toHaveBeenCalledWith("src/main.rs");
  });

  it("lists a folder's entries for the breadcrumb menus", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    const fetchTree = vi.spyOn(fileApi, "fetchFileTree").mockResolvedValue({
      path: "src",
      entries: [
        { name: "main.rs", path: "src/main.rs", type: "file", mtime: "" },
        { name: "nested", path: "src/nested", type: "directory", mtime: "" },
      ],
    });
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    const resolve = latestCodeEditorProps()?.pathSiblings;
    if (!resolve) throw new Error("the editor has no siblings resolver");
    expect(await Promise.resolve(resolve("src"))).toEqual([
      { path: "src/main.rs", name: "main.rs", folder: false, current: true },
      { path: "src/nested", name: "nested", folder: true, current: false },
    ]);
    expect(fetchTree).toHaveBeenCalledWith("default", "src");
  });

  it("forwards path navigation to the editor breadcrumbs", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    const onPathNavigate = vi.fn();
    render(<FileEditor path="src/main.rs" onPathNavigate={onPathNavigate} />);

    fireEvent.click(await screen.findByRole("button", { name: "src" }));
    expect(onPathNavigate).toHaveBeenCalledWith("src");
    expect(latestCodeEditorProps()?.onPathNavigate).toBe(onPathNavigate);
  });

  it("shows a structured load error and download alternative", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockRejectedValue(
      new fileApi.FileApiError(415, {
        error: "not_utf8",
        message: "File is not UTF-8",
      }),
    );
    render(<FileEditor path="image.bin" />);
    expect(await screen.findByText("File is not UTF-8")).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "Download file" }).getAttribute("href"),
    ).toBe("/api/files/download?project=default&path=image.bin");
  });

  it("offers reload and overwrite after a conflict", async () => {
    vi.spyOn(fileApi, "fetchFileText")
      .mockResolvedValueOnce({
        path: "a.txt",
        content: "one",
        encoding: "utf-8",
        size: 3,
        mtime: "",
        etag: "v1",
      })
      .mockResolvedValueOnce({
        path: "a.txt",
        content: "server",
        encoding: "utf-8",
        size: 6,
        mtime: "",
        etag: "v2",
      });
    vi.spyOn(fileApi, "saveFileText").mockRejectedValue(
      new fileApi.FileConflictError(409, {
        error: "file_changed",
        message: "changed",
      }),
    );
    render(<FileEditor path="a.txt" />);
    await screen.findByText("a.txt");
    // User edits arrive through the kit surface's change callback.
    act(() => {
      latestCodeEditorProps()?.onChange?.("local edit");
    });
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    // The header marks the buffer unsaved.
    expect(screen.getByRole("img", { name: "Unsaved changes" })).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(screen.getByText("File changed on the server.")).not.toBeNull(),
    );
    // The notice is the header's banner row, under the path.
    expect(
      document.querySelector('[data-slot="editor-header-banner"]'),
    ).not.toBeNull();
    expect(screen.getByRole("button", { name: "Reload" })).not.toBeNull();
    expect(screen.getByRole("button", { name: "Overwrite" })).not.toBeNull();
  });

  it("reads and saves the file against the active project", async () => {
    projectsApi.setProjects([
      { id: "default", alias: "Workspace", path: "/srv/project" },
      { id: "docs", alias: "Docs", path: "/srv/docs" },
    ]);
    projectsApi.chooseProject("docs");
    const read = stubTextFile();
    const save = vi.spyOn(fileApi, "saveFileText").mockResolvedValue({
      path: "src/main.rs",
      size: 4,
      mtime: "",
      etag: "v2",
    });

    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    expect(read).toHaveBeenCalledWith("docs", "src/main.rs");

    act(() => latestCodeEditorProps()?.onChange?.("next"));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith("docs", "src/main.rs", "next", "v1"),
    );
  });

  it("loads and saves the VS Code user settings through its own endpoint", async () => {
    const read = vi
      .spyOn(userSettingsApi, "fetchVscodeUserSettings")
      .mockResolvedValue({
        path: "/srv/data/User/settings.json",
        content: '{\n  "acme.ui.theme": "dark"\n}\n',
        encoding: "utf-8",
        size: 31,
        mtime: "",
        etag: "v1",
      });
    const save = vi
      .spyOn(userSettingsApi, "saveVscodeUserSettings")
      .mockResolvedValue({
        path: "/srv/data/User/settings.json",
        size: 35,
        mtime: "",
        etag: "v2",
      });
    const fetchText = vi.spyOn(fileApi, "fetchFileText");
    const saveText = vi.spyOn(fileApi, "saveFileText");

    render(<FileEditor path={VSCODE_USER_SETTINGS_PATH} />);
    await screen.findByText("settings.json");

    expect(read).toHaveBeenCalledTimes(1);
    expect(fetchText).not.toHaveBeenCalled();
    expect(latestCodeEditorProps()?.value).toBe(
      '{\n  "acme.ui.theme": "dark"\n}\n',
    );
    expect(latestCodeEditorProps()?.language).toBe("json");

    act(() =>
      latestCodeEditorProps()?.onChange?.('{\n  "acme.ui.theme": "light"\n}\n'),
    );
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(save).toHaveBeenCalledWith(
        '{\n  "acme.ui.theme": "light"\n}\n',
        "v1",
      ),
    );
    expect(saveText).not.toHaveBeenCalled();
  });

  it("reloads the user settings when configure fills them", async () => {
    vi.spyOn(userSettingsApi, "fetchVscodeUserSettings")
      .mockResolvedValueOnce({
        path: "/srv/data/User/settings.json",
        content: "{}\n",
        encoding: "utf-8",
        size: 3,
        mtime: "",
        etag: "v1",
      })
      .mockResolvedValueOnce({
        path: "/srv/data/User/settings.json",
        content: '{\n  "acme.ui.theme": "dark"\n}\n',
        encoding: "utf-8",
        size: 31,
        mtime: "",
        etag: "v2",
      });

    render(<FileEditor path={VSCODE_USER_SETTINGS_PATH} />);
    await screen.findByText("settings.json");
    expect(latestCodeEditorProps()?.value).toBe("{}\n");

    act(() => userSettingsApi.notifyVscodeUserSettingsChanged());

    await waitFor(() =>
      expect(latestCodeEditorProps()?.value).toBe(
        '{\n  "acme.ui.theme": "dark"\n}\n',
      ),
    );
  });

  it("re-reads the file when the active project changes", async () => {
    projectsApi.setProjects([
      { id: "default", alias: "Workspace", path: "/srv/project" },
      { id: "docs", alias: "Docs", path: "/srv/docs" },
    ]);
    projectsApi.chooseProject("default");
    const read = stubTextFile();

    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    expect(read).toHaveBeenLastCalledWith("default", "src/main.rs");

    act(() => projectsApi.chooseProject("docs"));

    await waitFor(() =>
      expect(read).toHaveBeenLastCalledWith("docs", "src/main.rs"),
    );
  });
});

const RUST_SERVER: LspServer = {
  id: "rust-analyzer",
  name: "rust-analyzer",
  languages: { rs: "rust" },
  initializationOptions: { linkedProjects: ["Cargo.toml"] },
  install: null,
  detected: "/usr/local/bin/rust-analyzer",
};

/** The reserved entry the server lists first when the backend is ready. */
const VSCODE_SERVER: LspServer = {
  id: "vscode",
  name: "VS Code extensions",
  languages: { rs: "rust" },
  initializationOptions: null,
  install: null,
  detected: "/home/user/.ttyx/extensions/ttyx.ttyx-language-facade-1.0.0",
};

function stubTextFile(path = "src/main.rs", content = "fn main() {}") {
  return vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
    path,
    content,
    encoding: "utf-8",
    size: content.length,
    mtime: "",
    etag: "v1",
  });
}

interface AttachedSession {
  handle: FakeHandle;
  binding: FakeBinding;
}

/** Stubs `acquire` with a session that is already synchronized and bound. */
function attachReady(path = "src/main.rs"): AttachedSession {
  const handle = new FakeHandle("rust-analyzer", path);
  const binding = new FakeBinding({
    documentUri: `file:///srv/workspace/${path}`,
    languageId: "rust",
  });
  handle.attach(binding);
  acquireMock.mockReturnValue(handle);
  return { handle, binding };
}

function attachPending(path = "src/main.rs"): FakeHandle {
  const handle = new FakeHandle("rust-analyzer", path);
  acquireMock.mockReturnValue(handle);
  return handle;
}

const position = (line: number, character: number) => ({ line, character });
const span = (
  line: number,
  character: number,
  endLine: number,
  endCharacter: number,
) => ({
  start: position(line, character),
  end: position(endLine, endCharacter),
});

function symbolFixture(): LspDocumentSymbol[] {
  return [
    {
      name: "helpers",
      kind: 12,
      range: span(0, 0, 5, 0),
      selectionRange: span(0, 4, 0, 11),
      children: [
        {
          name: "helper",
          kind: 12,
          range: span(2, 0, 4, 0),
          selectionRange: span(2, 8, 2, 14),
        },
      ],
    },
    {
      name: "main",
      kind: 12,
      range: span(7, 0, 9, 0),
      selectionRange: span(7, 3, 7, 7),
    },
  ];
}

describe("FileEditor LSP wiring", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    __resetLspCatalogForTests();
    __resetLspEnablementForTests();
    acquireMock.mockReset();
    resolveUriMock.mockReset();
    acquireMock.mockImplementation(
      (request: LspSessionRequest) =>
        new FakeHandle(request.presetId, request.path),
    );
  });

  afterEach(() => {
    resetKitMonacoCapture();
    cleanup();
  });

  it("attaches a session and forwards its binding on an eligible open", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { binding } = attachReady();

    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    expect(acquireMock).toHaveBeenCalledWith({
      presetId: "rust-analyzer",
      path: "src/main.rs",
      lspLanguageId: "rust",
      initializationOptions: { linkedProjects: ["Cargo.toml"] },
    });
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).toBe(binding));
  });

  it("stays syntax-only when the catalog is empty", async () => {
    stubTextFile();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    expect(acquireMock).not.toHaveBeenCalled();
    expect(latestCodeEditorProps()?.lsp).toBeNull();
    expect(latestCodeEditorProps()?.symbols).toBeUndefined();
    expect(latestCodeEditorProps()?.activeSymbolIds).toBeUndefined();
    expect(latestCodeEditorProps()?.onSymbolNavigate).toBeUndefined();
  });

  it("stays syntax-only when the preset is disabled", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    setLspEnabled("rust-analyzer", false);
    stubTextFile();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    expect(acquireMock).not.toHaveBeenCalled();
    expect(latestCodeEditorProps()?.lsp).toBeNull();
  });

  it("stays syntax-only when the preset is not detected", async () => {
    __installLspCatalogForTests([{ ...RUST_SERVER, detected: null }]);
    stubTextFile();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    expect(acquireMock).not.toHaveBeenCalled();
    expect(latestCodeEditorProps()?.lsp).toBeNull();
  });

  it("serves a file the vscode entry claims, then falls back when it is disabled", async () => {
    __installLspCatalogForTests([VSCODE_SERVER, RUST_SERVER]);
    stubTextFile();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    await waitFor(() =>
      expect(acquireMock).toHaveBeenCalledWith(
        expect.objectContaining({ presetId: "vscode", path: "src/main.rs" }),
      ),
    );

    act(() => setLspEnabled("vscode", false));
    await waitFor(() =>
      expect(acquireMock).toHaveBeenCalledWith(
        expect.objectContaining({ presetId: "rust-analyzer" }),
      ),
    );
  });

  it("falls back to the registry preset when the vscode entry is not detected", async () => {
    __installLspCatalogForTests([
      { ...VSCODE_SERVER, detected: null },
      RUST_SERVER,
    ]);
    stubTextFile();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    await waitFor(() =>
      expect(acquireMock).toHaveBeenCalledWith(
        expect.objectContaining({ presetId: "rust-analyzer" }),
      ),
    );
    expect(acquireMock).not.toHaveBeenCalledWith(
      expect.objectContaining({ presetId: "vscode" }),
    );
  });

  it("stays syntax-only when no preset claims the file", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile("README.txt", "notes");
    render(<FileEditor path="README.txt" />);
    await screen.findByText("README.txt");

    expect(acquireMock).not.toHaveBeenCalled();
    expect(latestCodeEditorProps()?.lsp).toBeNull();
  });

  it("attaches when the catalog finishes loading after the file opened", async () => {
    stubTextFile();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    expect(acquireMock).not.toHaveBeenCalled();

    const { binding } = attachReady();
    act(() => __installLspCatalogForTests([RUST_SERVER]));

    await waitFor(() => expect(acquireMock).toHaveBeenCalled());
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).toBe(binding));
  });

  it("releases the handle on unmount", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const handle = attachPending();
    const view = render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(acquireMock).toHaveBeenCalled());

    view.unmount();
    expect(handle.releaseCalls).toBe(1);
  });

  it("disabling a live preset releases the session and re-enabling re-attaches", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const first = attachReady();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() =>
      expect(latestCodeEditorProps()?.lsp).toBe(first.binding),
    );

    act(() => setLspEnabled("rust-analyzer", false));
    await waitFor(() => expect(first.handle.releaseCalls).toBe(1));
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).toBeNull());

    const second = attachReady();
    act(() => setLspEnabled("rust-analyzer", true));
    await waitFor(() =>
      expect(latestCodeEditorProps()?.lsp).toBe(second.binding),
    );
  });

  it("drops the binding when the session dies", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { handle, binding } = attachReady();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).toBe(binding));

    act(() => handle.die());
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).toBeNull());
  });

  it("re-acquires for a new path", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const first = attachReady("src/main.rs");
    const view = render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() =>
      expect(latestCodeEditorProps()?.lsp).toBe(first.binding),
    );

    const second = attachReady("src/other.rs");
    view.rerender(<FileEditor path="src/other.rs" />);

    await waitFor(() => expect(first.handle.releaseCalls).toBe(1));
    await waitFor(() =>
      expect(acquireMock).toHaveBeenCalledWith(
        expect.objectContaining({ path: "src/other.rs" }),
      ),
    );
    await waitFor(() =>
      expect(latestCodeEditorProps()?.lsp).toBe(second.binding),
    );
  });

  it("notifies the attached session after a successful save", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { handle } = attachReady();
    const save = vi.spyOn(fileApi, "saveFileText").mockResolvedValue({
      path: "src/main.rs",
      size: 4,
      mtime: "",
      etag: "v2",
    });
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    act(() => latestCodeEditorProps()?.onChange?.("next"));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    await waitFor(() => expect(handle.notifySavedCalls).toBe(1));
  });

  it("does not notify the session after a conflicted save", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { handle } = attachReady();
    vi.spyOn(fileApi, "saveFileText").mockRejectedValue(
      new fileApi.FileConflictError(409, {
        error: "file_changed",
        message: "changed",
      }),
    );
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    act(() => latestCodeEditorProps()?.onChange?.("next"));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.getByText("File changed on the server.")).not.toBeNull(),
    );
    expect(handle.notifySavedCalls).toBe(0);
  });

  it("does not notify the session after a failed save", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { handle } = attachReady();
    vi.spyOn(fileApi, "saveFileText").mockRejectedValue(
      new Error("network down"),
    );
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    act(() => latestCodeEditorProps()?.onChange?.("next"));
    await waitFor(() =>
      expect(
        (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement)
          .disabled,
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() =>
      expect(screen.getByText("network down")).not.toBeNull(),
    );
    expect(handle.notifySavedCalls).toBe(0);
  });

  it("feeds document symbols into the breadcrumbs and navigates selections", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { binding } = attachReady();
    binding.symbols = symbolFixture();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    await waitFor(() =>
      expect(latestCodeEditorProps()?.symbols).toEqual([
        {
          id: "0",
          name: "helpers",
          children: [{ id: "0.0", name: "helper" }],
        },
        { id: "1", name: "main" },
      ]),
    );

    act(() => binding.emitCursorSymbol([0, 0]));
    await waitFor(() =>
      expect(latestCodeEditorProps()?.activeSymbolIds).toEqual(["0", "0.0"]),
    );

    act(() => latestCodeEditorProps()?.onSymbolNavigate?.("0.0"));
    expect(binding.revealCalls).toEqual([[0, 0]]);
  });

  it("consumes a pending reveal and hands it to the kit editor", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    requestReveal("src/main.rs", { line: 3, column: 8 });
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    expect(latestCodeEditorProps()?.reveal).toEqual({ line: 3, column: 8 });
    // Consumed: remounting without a new request sees no stale intent.
    expect(consumePendingReveal("src/main.rs")).toBeNull();
  });

  it("applies later reveal requests against the same open file", async () => {
    vi.spyOn(fileApi, "fetchFileText").mockResolvedValue({
      path: "src/main.rs",
      content: "fn main() {}",
      encoding: "utf-8",
      size: 12,
      mtime: "",
      etag: "v1",
    });
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    expect(latestCodeEditorProps()?.reveal ?? null).toBeNull();

    act(() => requestReveal("src/main.rs", { line: 9, column: 2 }));
    expect(latestCodeEditorProps()?.reveal).toEqual({ line: 9, column: 2 });
  });

  // Cross-file LSP navigation (fix-lsp-definition-navigation, task 2.2).
  it("opens a cross-file definition through the file-open seam with a reveal", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    const { handle } = attachReady();
    vi.mocked(openFile).mockClear();
    resolveUriMock.mockReturnValue("src/other.rs");
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    const open = latestCodeEditorProps()?.onOpenResource;
    if (!open) throw new Error("the editor has no resource opener");
    const uri = "file:///srv/workspace/src/other.rs";
    expect(await open(uri, { line: 12, column: 3 })).toBe(true);
    expect(resolveUriMock).toHaveBeenCalledWith(handle, uri);
    expect(openFile).toHaveBeenCalledWith("src/other.rs", {
      reveal: { line: 12, column: 3 },
    });
  });

  it("opens without a reveal when the location carries no selection", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    attachReady();
    vi.mocked(openFile).mockClear();
    resolveUriMock.mockReturnValue("src/other.rs");
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    const open = latestCodeEditorProps()?.onOpenResource;
    if (!open) throw new Error("the editor has no resource opener");
    expect(await open("file:///srv/workspace/src/other.rs", null)).toBe(true);
    expect(openFile).toHaveBeenCalledWith("src/other.rs", undefined);
  });

  it("reveals an already-open target through the intent seam", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    attachReady();
    // Mirror the real seam's monaco branch: the reveal travels as an intent.
    vi.mocked(openFile).mockImplementation((target, options) => {
      if (options?.reveal) requestReveal(target, options.reveal);
    });
    resolveUriMock.mockReturnValue("src/main.rs");
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    const open = latestCodeEditorProps()?.onOpenResource;
    if (!open) throw new Error("the editor has no resource opener");
    await act(async () => {
      expect(
        await open("file:///srv/workspace/src/main.rs", {
          line: 9,
          column: 2,
        }),
      ).toBe(true);
    });
    expect(latestCodeEditorProps()?.reveal).toEqual({ line: 9, column: 2 });
  });

  it("declines a URI outside the session's file root", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    attachReady();
    vi.mocked(openFile).mockClear();
    resolveUriMock.mockReturnValue(null);
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(latestCodeEditorProps()?.lsp).not.toBeNull());

    const open = latestCodeEditorProps()?.onOpenResource;
    if (!open) throw new Error("the editor has no resource opener");
    expect(await open("file:///etc/passwd", { line: 1, column: 1 })).toBe(
      false,
    );
    expect(openFile).not.toHaveBeenCalled();
  });

  it("declines before the session reports its file root", async () => {
    __installLspCatalogForTests([RUST_SERVER]);
    stubTextFile();
    attachPending();
    vi.mocked(openFile).mockClear();
    resolveUriMock.mockReturnValue(null);
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");
    await waitFor(() => expect(acquireMock).toHaveBeenCalled());

    const open = latestCodeEditorProps()?.onOpenResource;
    if (!open) throw new Error("the editor has no resource opener");
    expect(
      await open("file:///srv/workspace/src/other.rs", {
        line: 4,
        column: 1,
      }),
    ).toBe(false);
    expect(openFile).not.toHaveBeenCalled();
  });

  it("declines without consulting the manager when no session is attached", async () => {
    stubTextFile();
    vi.mocked(openFile).mockClear();
    render(<FileEditor path="src/main.rs" />);
    await screen.findByText("main.rs");

    const open = latestCodeEditorProps()?.onOpenResource;
    if (!open) throw new Error("the editor has no resource opener");
    expect(
      await open("file:///srv/workspace/src/other.rs", {
        line: 4,
        column: 1,
      }),
    ).toBe(false);
    expect(resolveUriMock).not.toHaveBeenCalled();
    expect(openFile).not.toHaveBeenCalled();
  });
});
