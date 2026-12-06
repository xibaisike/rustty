import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  searchWorkspaceFiles: vi.fn(),
  searchWorkspaceContent: vi.fn(),
}));

import { __resetWorkspaceSearchForTests } from "../../../controller/WorkspaceSearchController";
import { openSurface } from "../../../dock/controller/SurfaceZonesController";
import { openVimFile } from "../../../dock/sessionActions";
import {
  __resetRevealIntentForTests,
  consumePendingReveal,
} from "../../../files/revealIntent";
import { __resetSearchModeForTests } from "../../../files/searchIntents";
import { __resetSearchScopeForTests } from "../../../files/searchScope";
import { addRoutingRule, resetFileRouting } from "../../../files/store";
import { FileSearchPanel } from "../FileSearchPanel";

vi.mock("../../../dock/controller/SurfaceZonesController", () => ({
  openSurface: vi.fn(),
}));

vi.mock("../../../dock/sessionActions", () => ({
  openVimFile: vi.fn(),
}));

vi.mock("../../../utils/fileApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/fileApi")>();
  return {
    ...actual,
    searchWorkspaceFiles: h.searchWorkspaceFiles,
    searchWorkspaceContent: h.searchWorkspaceContent,
  };
});

async function filenameSearch(query: string): Promise<void> {
  fireEvent.change(screen.getByLabelText("Search workspace files"), {
    target: { value: query },
  });
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
}

async function contentSearch(query: string): Promise<void> {
  fireEvent.change(screen.getByLabelText("Search workspace"), {
    target: { value: query },
  });
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
}

describe("FileSearchPanel routing", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    resetFileRouting();
    localStorage.clear();
    __resetWorkspaceSearchForTests();
    __resetRevealIntentForTests();
    __resetSearchScopeForTests();
    __resetSearchModeForTests();
    h.searchWorkspaceFiles.mockResolvedValue({
      files: [
        { path: "src/tool.py", name: "tool.py", type: "file", mtime: "" },
        { path: "docs/tool.md", name: "tool.md", type: "file", mtime: "" },
        { path: "src/tool.ts", name: "tool.ts", type: "file", mtime: "" },
      ],
      complete: true,
    });
    h.searchWorkspaceContent.mockResolvedValue({
      files: [],
      complete: true,
      skippedBinary: 0,
      skippedLarge: 0,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    __resetWorkspaceSearchForTests();
  });

  test("filename results open through their configured editor", async () => {
    addRoutingRule("py", "vim");
    addRoutingRule("md", "notebook");
    render(<FileSearchPanel />);
    fireEvent.click(screen.getByRole("button", { name: "Files" }));
    await filenameSearch("tool");

    fireEvent.click(screen.getByText("src/tool.py"));
    expect(openVimFile).toHaveBeenCalledWith("src/tool.py", "center");
    expect(openSurface).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("docs/tool.md"));
    expect(openSurface).toHaveBeenCalledWith("notebook", "docs/tool.md", {
      home: "center",
    });

    fireEvent.click(screen.getByText("src/tool.ts"));
    expect(openSurface).toHaveBeenLastCalledWith("editor", "src/tool.ts", {
      home: "center",
    });
    // Plain filename activation stores no reveal intent.
    expect(consumePendingReveal("src/tool.ts")).toBeNull();
  });

  test("a content match rides the reveal seam to the editor surface (4.3)", async () => {
    h.searchWorkspaceContent.mockResolvedValue({
      files: [
        {
          path: "src/tool.ts",
          etag: "e1",
          totalMatches: 1,
          truncated: false,
          matches: [
            {
              line: 42,
              column: 7,
              match: "tool",
              lineText: "const tool = 1",
              start: 6,
              end: 10,
            },
          ],
        },
      ],
      complete: true,
      skippedBinary: 0,
      skippedLarge: 0,
    });
    const { container } = render(<FileSearchPanel />);
    await contentSearch("tool");

    const rows = container.querySelectorAll(".filesystem-search-result");
    expect(rows).toHaveLength(1);
    // Result rows are real buttons, so keyboard users activate with Enter.
    expect(rows[0].tagName).toBe("BUTTON");
    fireEvent.click(rows[0]);

    // The reveal rides the open-file seam: editor surface plus a pending
    // position the Monaco editor will consume on load.
    expect(openSurface).toHaveBeenCalledWith("editor", "src/tool.ts", {
      home: "center",
    });
    expect(consumePendingReveal("src/tool.ts")).toEqual({
      line: 42,
      column: 7,
    });
    expect(openVimFile).not.toHaveBeenCalled();

    // The result list lives in the shared model: opening the file in the
    // editor zone never unmounts or displaces it.
    expect(
      container.querySelectorAll(".filesystem-search-result"),
    ).toHaveLength(1);
  });
});
