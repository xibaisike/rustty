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
  replaceWorkspaceContent: vi.fn(),
  openFile: vi.fn(),
  activateSidebarPanel: vi.fn(),
}));

vi.mock("../../../utils/fileApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/fileApi")>();
  return {
    ...actual,
    searchWorkspaceFiles: h.searchWorkspaceFiles,
    searchWorkspaceContent: h.searchWorkspaceContent,
    replaceWorkspaceContent: h.replaceWorkspaceContent,
  };
});

vi.mock("../../../dock/fileActions", () => ({ openFile: h.openFile }));

vi.mock("../../../dock/sidebarActions", () => ({
  activateSidebarPanel: h.activateSidebarPanel,
}));

import { __resetWorkspaceSearchForTests } from "../../../controller/WorkspaceSearchController";
import { __resetSearchModeForTests } from "../../../files/searchIntents";
import {
  __resetSearchScopeForTests,
  requestFolderSearch,
} from "../../../files/searchScope";
import { installGlobalChords } from "../../../hotkeys/globalChords";
import { __resetHotkeysForTests } from "../../../hotkeys/store";
import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
} from "../../../models/ThemeCatalogModel";
import { testThemeCatalog } from "../../../testkit/themeCatalog";
import { setIconTheme } from "../../../theme";
import {
  type ContentSearchFile,
  type ContentSearchMatch,
  type ContentSearchPage,
  FileApiError,
} from "../../../utils/fileApi";
import { FileSearchPanel } from "../FileSearchPanel";

const queryInput = () =>
  screen.getByLabelText("Search workspace") as HTMLInputElement;
const filesQueryInput = () =>
  screen.getByLabelText("Search workspace files") as HTMLInputElement;
const folderInput = () => screen.getByLabelText(/Folder/) as HTMLInputElement;
/** The mode chips and the option toggles are both pressed buttons. */
const modeButton = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const filtersDisclosure = () => screen.getByRole("button", { name: "Filters" });

/** Include/exclude live behind a disclosure; expand it once per flow. */
function expandFilters(): void {
  const toggle = filtersDisclosure();
  if (toggle.getAttribute("aria-expanded") === "true") return;
  fireEvent.click(toggle);
}

const match = (over: Partial<ContentSearchMatch> = {}): ContentSearchMatch => ({
  line: 1,
  column: 1,
  match: "foo",
  lineText: "foo bar",
  start: 0,
  end: 3,
  ...over,
});

const contentFile = (
  over: Partial<ContentSearchFile> = {},
): ContentSearchFile => ({
  path: "src/a.ts",
  etag: "e1",
  totalMatches: 1,
  truncated: false,
  matches: [match()],
  ...over,
});

const contentPage = (
  files: ContentSearchFile[] = [],
  over: Partial<ContentSearchPage> = {},
): ContentSearchPage => ({
  files,
  complete: true,
  skippedBinary: 0,
  skippedLarge: 0,
  ...over,
});

/** Type a content query and run the debounce. */
async function contentSearch(value: string): Promise<void> {
  fireEvent.change(queryInput(), { target: { value } });
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
}

/** Click a mode chip and run the debounce so the carried query re-searches. */
async function switchMode(name: string): Promise<void> {
  fireEvent.click(modeButton(name));
  await act(async () => {
    vi.advanceTimersByTime(300);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  localStorage.clear();
  __resetWorkspaceSearchForTests();
  __resetSearchScopeForTests();
  __resetSearchModeForTests();
  __resetHotkeysForTests();
  __installThemeCatalogForTests(testThemeCatalog());
  h.searchWorkspaceFiles.mockResolvedValue({ files: [], complete: true });
  h.searchWorkspaceContent.mockResolvedValue(contentPage());
  h.replaceWorkspaceContent.mockResolvedValue({ results: [] });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __resetWorkspaceSearchForTests();
  __resetSearchScopeForTests();
  __resetSearchModeForTests();
  __resetThemeCatalogForTests();
});

describe("modes (4.1)", () => {
  test("Text mode is the default: query on top, toggles below, filters collapsed", () => {
    render(<FileSearchPanel />);
    expect(queryInput()).not.toBeNull();
    expect(modeButton("Text").getAttribute("aria-pressed")).toBe("true");
    expect(modeButton("Files").getAttribute("aria-pressed")).toBe("false");
    for (const name of ["Match case", "Whole word", "Regular expression"]) {
      expect(modeButton(name).getAttribute("aria-pressed")).toBe("false");
    }
    // Files-to-include/exclude live behind the disclosure, not inline.
    expect(screen.queryByLabelText("Files to include")).toBeNull();
    expect(filtersDisclosure().getAttribute("aria-expanded")).toBe("false");

    expandFilters();
    expect(screen.getByLabelText("Files to include")).not.toBeNull();
    expect(screen.getByLabelText("Files to exclude")).not.toBeNull();
  });

  test("the clear button empties the query and returns the panel to idle", async () => {
    render(<FileSearchPanel />);
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear.hasAttribute("disabled")).toBe(true);

    await contentSearch("kept");
    expect(h.searchWorkspaceContent).toHaveBeenCalled();
    fireEvent.click(clear);

    expect(queryInput().value).toBe("");
    expect(
      screen.getByText("Type a query to search file contents."),
    ).not.toBeNull();
  });

  test("switching modes carries the query and re-searches under the new meaning", async () => {
    render(<FileSearchPanel />);
    await contentSearch("kept");
    expect(h.searchWorkspaceContent).toHaveBeenCalledWith(
      "default",
      "kept",
      expect.objectContaining({ limit: 50 }),
    );

    await switchMode("Files");
    expect(modeButton("Files").getAttribute("aria-pressed")).toBe("true");
    expect(filesQueryInput().value).toBe("kept");
    expect(folderInput()).not.toBeNull();
    expect(h.searchWorkspaceFiles).toHaveBeenCalledWith(
      "default",
      "kept",
      "",
      expect.objectContaining({ limit: 50 }),
    );

    // Back to Text: each mode kept its query; no redundant re-request when
    // nothing changed.
    fireEvent.click(modeButton("Text"));
    expect(modeButton("Text").getAttribute("aria-pressed")).toBe("true");
    expect(queryInput().value).toBe("kept");
    const calls = h.searchWorkspaceContent.mock.calls.length;
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(h.searchWorkspaceContent.mock.calls.length).toBe(calls);
  });

  test("query and results survive a remount (the model is app-wide)", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([contentFile({ path: "src/a.ts" })]),
    );
    render(<FileSearchPanel />);
    await contentSearch("foo");
    expect(screen.getByText("src/a.ts")).toBeTruthy();

    cleanup();
    render(<FileSearchPanel />);

    expect(queryInput().value).toBe("foo");
    expect(screen.getByText("src/a.ts")).toBeTruthy();
  });
});

describe("folder-scope intent", () => {
  test("a pending scope pre-fills the Folder field in Files mode and focuses the query on mount", () => {
    requestFolderSearch("src/app");

    render(<FileSearchPanel />);

    expect(folderInput().value).toBe("src/app");
    // The focus is deferred one macrotask so it lands after the surface
    // activation that rides along with the intent has made the panel visible.
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.activeElement).toBe(filesQueryInput());
  });

  test("a scope requested while the panel is open applies on notification", () => {
    render(<FileSearchPanel />);

    act(() => requestFolderSearch("docs"));

    expect(folderInput().value).toBe("docs");
    expect(modeButton("Files").getAttribute("aria-pressed")).toBe("true");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.activeElement).toBe(filesQueryInput());
  });

  test("the pending scope is one-shot: a new model does not re-apply it", () => {
    requestFolderSearch("docs");
    render(<FileSearchPanel />);
    expect(folderInput().value).toBe("docs");

    cleanup();
    // A fresh model (the app-wide singleton is recreated) must not re-apply
    // the consumed intent.
    __resetWorkspaceSearchForTests();
    render(<FileSearchPanel />);

    expect(queryInput()).not.toBeNull();
    expect(screen.queryByLabelText(/Folder/)).toBeNull();
  });

  test("manual editing after the handoff behaves exactly as before", async () => {
    requestFolderSearch("src/app");
    render(<FileSearchPanel />);
    expect(folderInput().value).toBe("src/app");

    fireEvent.change(folderInput(), { target: { value: "lib" } });
    expect(folderInput().value).toBe("lib");

    fireEvent.change(filesQueryInput(), { target: { value: "tool" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(h.searchWorkspaceFiles).toHaveBeenCalledWith(
      "default",
      "tool",
      "lib",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("mounting without an intent issues no filename search", () => {
    render(<FileSearchPanel />);

    expect(screen.queryByLabelText(/Folder/)).toBeNull();
    expect(h.searchWorkspaceFiles).not.toHaveBeenCalled();
  });
});

describe("themed result icons (catalog glyphs)", () => {
  const search = async (files: Array<{ name: string; path: string }>) => {
    h.searchWorkspaceFiles.mockResolvedValue({
      files: files.map((file) => ({ ...file, type: "file", mtime: "" })),
      complete: true,
    });
    render(<FileSearchPanel />);
    await switchMode("Files");
    fireEvent.change(filesQueryInput(), { target: { value: "q" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
  };
  const rowIconSrc = (path: string): string | null =>
    screen
      .getByText(path)
      .closest("button")
      ?.querySelector("img")
      ?.getAttribute("src") ?? null;

  test("Files rows carry the icon theme's asset URL per name/extension", async () => {
    setIconTheme("webstorm");
    await search([
      { name: "app.ts", path: "src/app.ts" },
      { name: "notes.md", path: "docs/notes.md" },
    ]);

    expect(rowIconSrc("src/app.ts")).toBe(
      "/api/appearance/icons/webstorm/typescript",
    );
    expect(rowIconSrc("docs/notes.md")).toBe(
      "/api/appearance/icons/webstorm/markdown",
    );
  });

  test("an exact-name rule beats the extension on Files rows", async () => {
    setIconTheme("webstorm");
    await search([{ name: "package.json", path: "package.json" }]);

    expect(rowIconSrc("package.json")).toBe(
      "/api/appearance/icons/webstorm/package-json",
    );
  });

  test("switching the icon theme repaints the Files rows", async () => {
    setIconTheme("webstorm");
    await search([{ name: "app.ts", path: "src/app.ts" }]);
    expect(rowIconSrc("src/app.ts")).toBe(
      "/api/appearance/icons/webstorm/typescript",
    );

    act(() => setIconTheme("symbols"));

    expect(rowIconSrc("src/app.ts")).toBe("/api/appearance/icons/symbols/ts-o");
  });

  test("without a catalog the kit's generic sprite glyph paints", async () => {
    __resetThemeCatalogForTests();
    await search([{ name: "app.ts", path: "src/app.ts" }]);

    const row = screen.getByText("src/app.ts").closest("button");
    expect(row?.querySelector("img")).toBeNull();
    expect(row?.querySelector("use")?.getAttribute("href")).toBe("#kit-file-2");
  });

  test("content group headers carry the themed file glyph", async () => {
    setIconTheme("webstorm");
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([contentFile({ path: "src/app.ts" })]),
    );
    render(<FileSearchPanel />);
    await contentSearch("foo");

    expect(rowIconSrc("src/app.ts")).toBe(
      "/api/appearance/icons/webstorm/typescript",
    );
  });
});

describe("content search controls (4.1)", () => {
  test("typing debounces a request carrying the query and limit", async () => {
    render(<FileSearchPanel />);
    fireEvent.change(queryInput(), { target: { value: "hello" } });
    expect(h.searchWorkspaceContent).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(h.searchWorkspaceContent).toHaveBeenCalledWith(
      "default",
      "hello",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("toggles and patterns re-query with the new interpretation", async () => {
    render(<FileSearchPanel />);
    await contentSearch("foo");

    fireEvent.click(modeButton("Match case"));
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(modeButton("Match case").getAttribute("aria-pressed")).toBe("true");
    expect(h.searchWorkspaceContent).toHaveBeenLastCalledWith(
      "default",
      "foo",
      expect.objectContaining({ matchCase: true }),
    );

    fireEvent.click(modeButton("Regular expression"));
    expandFilters();
    fireEvent.change(screen.getByLabelText("Files to include"), {
      target: { value: "src/**" },
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(h.searchWorkspaceContent).toHaveBeenLastCalledWith(
      "default",
      "foo",
      expect.objectContaining({ regex: true, include: "src/**" }),
    );
  });

  test("an invalid regular expression shows inline feedback, keeps the query and results, and retries", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([contentFile({ path: "src/a.ts" })]),
    );
    render(<FileSearchPanel />);
    await contentSearch("valid");
    expect(screen.getByText("src/a.ts")).toBeTruthy();

    h.searchWorkspaceContent.mockRejectedValue(
      new FileApiError(400, {
        error: "bad_request",
        message: "Invalid regular expression",
      }),
    );
    await contentSearch("valid(");

    expect(screen.getByText("Invalid regular expression")).toBeTruthy();
    expect(queryInput().value).toBe("valid(");
    expect(screen.getByText("src/a.ts")).toBeTruthy();

    // The retry affordance re-issues the same request.
    const calls = h.searchWorkspaceContent.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => {});
    expect(h.searchWorkspaceContent).toHaveBeenLastCalledWith(
      "default",
      "valid(",
      expect.objectContaining({ limit: 50 }),
    );
    expect(h.searchWorkspaceContent.mock.calls.length).toBe(calls + 1);
  });
});

describe("grouped results and feedback (4.2)", () => {
  test("results group by file, collapse, and highlight the matched text", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([
        contentFile({
          path: "src/a.ts",
          totalMatches: 2,
          matches: [match(), match({ line: 9 })],
        }),
        contentFile({ path: "src/b.ts", etag: "e2" }),
      ]),
    );
    const { container } = render(<FileSearchPanel />);
    await contentSearch("foo");

    // One group per file, labeled with path and total match count.
    const headerA = screen.getByText("src/a.ts").closest("button");
    expect(headerA).not.toBeNull();
    expect(screen.getByText("src/b.ts")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
    expect(
      container.querySelectorAll(".filesystem-search-result"),
    ).toHaveLength(3);

    // The summary above the list accounts matches and files.
    expect(screen.getByText("3 results in 2 files")).toBeTruthy();

    // Collapsing one group's matches leaves the other expanded.
    fireEvent.click(headerA as HTMLButtonElement);
    expect(headerA?.getAttribute("aria-expanded")).toBe("false");
    expect(
      container.querySelectorAll(".filesystem-search-result"),
    ).toHaveLength(1);
    expect(
      screen
        .getByText("src/b.ts")
        .closest("button")
        ?.getAttribute("aria-expanded"),
    ).toBe("true");

    // The matched text is highlighted inside the line previews.
    fireEvent.click(headerA as HTMLButtonElement);
    const marks = [...container.querySelectorAll("mark")].map(
      (markEl) => markEl.textContent,
    );
    expect(marks.filter((text) => text === "foo")).toHaveLength(3);
  });

  test("a truncated group shows the capped count against the total", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([
        contentFile({ path: "src/hot.ts", totalMatches: 100, truncated: true }),
      ]),
    );
    render(<FileSearchPanel />);
    await contentSearch("foo");

    expect(screen.getByText("first 1 of 100")).toBeTruthy();
  });

  test("a long line is truncated around the match, never hiding it", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([
        contentFile({
          path: "src/long.ts",
          matches: [
            match({
              column: 151,
              match: "foo",
              lineText: `${"a".repeat(150)}foo${"b".repeat(150)}`,
              start: 150,
              end: 153,
            }),
          ],
        }),
      ]),
    );
    const { container } = render(<FileSearchPanel />);
    await contentSearch("foo");

    const row = container.querySelector(".filesystem-search-result");
    expect(row).not.toBeNull();
    const mark = row?.querySelector("mark");
    expect(mark?.textContent).toBe("foo");
    // The preview is sliced around the match with ellipses marking the cuts;
    // the raw 150-character runs never render.
    expect(row?.textContent).toContain("…");
    expect(row?.textContent).not.toContain("a".repeat(150));
    expect(row?.textContent).not.toContain("b".repeat(150));
  });

  test("a running search shows a notice instead of the empty state", async () => {
    let resolveSearch!: (page: ContentSearchPage) => void;
    h.searchWorkspaceContent.mockImplementation(
      () =>
        new Promise<ContentSearchPage>((resolve) => {
          resolveSearch = resolve;
        }),
    );
    render(<FileSearchPanel />);
    fireEvent.change(queryInput(), { target: { value: "foo" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(screen.getByText("Searching…")).toBeTruthy();
    expect(screen.queryByText(/No results/)).toBeNull();

    resolveSearch(contentPage());
    await act(async () => {});
    expect(screen.queryByText("Searching…")).toBeNull();
  });

  test("zero matches name the query and the active filters", async () => {
    render(<FileSearchPanel />);
    expandFilters();
    fireEvent.change(screen.getByLabelText("Files to include"), {
      target: { value: "src/**" },
    });
    await contentSearch("hello");

    expect(screen.getByText('No results for "hello".')).toBeTruthy();
    expect(screen.getByText('Filters: include "src/**".')).toBeTruthy();
  });

  test("partial traversal and skipped files are surfaced", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([contentFile()], {
        complete: false,
        skippedBinary: 3,
        skippedLarge: 2,
      }),
    );
    render(<FileSearchPanel />);
    await contentSearch("foo");

    expect(
      screen.getByText("Results may be partial; refine your query."),
    ).toBeTruthy();
    expect(
      screen.getByText("Skipped 3 binary and 2 oversized files."),
    ).toBeTruthy();
  });

  test("a 404 shows the unavailable notice with a retry", async () => {
    h.searchWorkspaceContent.mockRejectedValue(
      new FileApiError(404, { error: "not_found", message: "nope" }),
    );
    render(<FileSearchPanel />);
    await contentSearch("foo");

    expect(screen.getByText("Content search is unavailable.")).toBeTruthy();

    h.searchWorkspaceContent.mockResolvedValue(contentPage([contentFile()]));
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => {});
    expect(screen.queryByText("Content search is unavailable.")).toBeNull();
    expect(screen.getByText("src/a.ts")).toBeTruthy();
  });

  test("load more resumes with the cursor and appends groups", async () => {
    h.searchWorkspaceContent
      .mockImplementationOnce(async () =>
        contentPage([contentFile({ path: "src/a.ts" })], {
          nextCursor: "c1",
        }),
      )
      .mockImplementationOnce(async () =>
        contentPage([contentFile({ path: "src/b.ts", etag: "e2" })]),
      );
    render(<FileSearchPanel />);
    await contentSearch("foo");
    fireEvent.click(screen.getByRole("button", { name: "Load more" }));
    await act(async () => {});

    expect(h.searchWorkspaceContent).toHaveBeenLastCalledWith(
      "default",
      "foo",
      expect.objectContaining({ cursor: "c1" }),
    );
    expect(screen.getByText("src/a.ts")).toBeTruthy();
    expect(screen.getByText("src/b.ts")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });
});

describe("Files mode feedback", () => {
  async function filesSearch(value: string): Promise<void> {
    fireEvent.change(filesQueryInput(), { target: { value } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
  }

  test("running, empty, and filtered-empty states are distinguished", async () => {
    let resolveSearch!: (result: { files: never[]; complete: boolean }) => void;
    h.searchWorkspaceFiles.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSearch = resolve as typeof resolveSearch;
        }),
    );
    render(<FileSearchPanel />);
    await switchMode("Files");
    fireEvent.change(filesQueryInput(), { target: { value: "q" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(screen.getByText("Searching…")).toBeTruthy();

    resolveSearch({ files: [], complete: true });
    await act(async () => {});
    expect(screen.getByText('No files found for "q".')).toBeTruthy();
  });

  test("an error keeps its message beside a retry action", async () => {
    h.searchWorkspaceFiles.mockRejectedValue(new Error("boom"));
    render(<FileSearchPanel />);
    await switchMode("Files");
    await filesSearch("tool");

    expect(screen.getByText("boom")).toBeTruthy();

    h.searchWorkspaceFiles.mockResolvedValue({
      files: [
        { path: "src/tool.ts", name: "tool.ts", type: "file", mtime: "" },
      ],
      complete: true,
    });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await act(async () => {});
    expect(screen.queryByText("boom")).toBeNull();
    expect(screen.getByText("src/tool.ts")).toBeTruthy();
  });

  test("results show a file count above the list", async () => {
    h.searchWorkspaceFiles.mockResolvedValue({
      files: [
        { path: "src/tool.ts", name: "tool.ts", type: "file", mtime: "" },
        { path: "docs/tool.md", name: "tool.md", type: "file", mtime: "" },
      ],
      complete: true,
    });
    render(<FileSearchPanel />);
    await switchMode("Files");
    await filesSearch("tool");

    expect(screen.getByText("2 files")).toBeTruthy();
  });
});

describe("match activation (4.3)", () => {
  test("a match row opens the file at its 1-based position and the list stays", async () => {
    h.searchWorkspaceContent.mockResolvedValue(
      contentPage([
        contentFile({
          path: "src/a.ts",
          matches: [match({ line: 42, column: 7, match: "foobar" })],
        }),
      ]),
    );
    const { container } = render(<FileSearchPanel />);
    await contentSearch("foo");

    const row = container.querySelector(".filesystem-search-result");
    expect(row).not.toBeNull();
    fireEvent.click(row as HTMLElement);

    expect(h.openFile).toHaveBeenCalledWith("src/a.ts", {
      reveal: { line: 42, column: 7 },
    });
    // The result list lives in the shared model, not the view: navigating
    // the editor surface never unmounts or clears it.
    expect(
      container.querySelectorAll(".filesystem-search-result"),
    ).toHaveLength(1);
    expect(screen.getByText("src/a.ts")).toBeTruthy();
  });
});

describe("reviewed replace (4.4)", () => {
  const twoFiles = () =>
    contentPage([
      contentFile({
        path: "src/a.ts",
        matches: [
          match({ line: 1, start: 0, end: 3 }),
          match({ line: 4, start: 20, end: 23 }),
        ],
        totalMatches: 2,
      }),
      contentFile({ path: "src/b.ts", etag: "e2" }),
    ]);

  test("the replace review expands per-match selection, all selected by default", async () => {
    h.searchWorkspaceContent.mockResolvedValue(twoFiles());
    render(<FileSearchPanel />);
    await contentSearch("foo");
    expect(screen.queryByLabelText(/With/)).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(screen.getByLabelText(/With/)).toBeTruthy();
    // The selection scope is stated before any replace action.
    expect(screen.getByText("3 of 3 matches selected")).toBeTruthy();

    const groupBox = screen.getByLabelText("Select matches in src/a.ts");
    expect(groupBox.getAttribute("aria-checked")).toBe("true");
    expect(
      screen
        .getByLabelText("Select match in src/a.ts line 4")
        .getAttribute("aria-checked"),
    ).toBe("true");

    // The per-file checkbox toggles every match of the file at once.
    fireEvent.click(groupBox);
    expect(
      screen
        .getByLabelText("Select match in src/a.ts line 1")
        .getAttribute("aria-checked"),
    ).toBe("false");
    expect(screen.getByText("1 of 3 matches selected")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Select match in src/a.ts line 1"));
    expect(
      screen
        .getByLabelText("Select match in src/a.ts line 1")
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  test("replace-in-file submits only that file's selected matches with its etag", async () => {
    h.searchWorkspaceContent.mockResolvedValue(twoFiles());
    h.replaceWorkspaceContent.mockResolvedValue({
      results: [{ path: "src/a.ts", status: "replaced", etag: "e1b" }],
    });
    render(<FileSearchPanel />);
    await contentSearch("foo");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.change(screen.getByLabelText(/With/), {
      target: { value: "bar" },
    });
    fireEvent.click(screen.getByLabelText("Select match in src/a.ts line 4"));

    fireEvent.click(
      screen.getByRole("button", { name: "Replace in src/a.ts" }),
    );
    await act(async () => {});

    expect(h.replaceWorkspaceContent).toHaveBeenCalledWith(
      "default",
      [
        {
          path: "src/a.ts",
          etag: "e1",
          edits: [{ start: 0, end: 3, replacement: "bar" }],
        },
      ],
      expect.objectContaining({ query: "foo", regex: false }),
    );
    // The group updates to a receipt and drops out of further replacement.
    expect(screen.getByText("Replaced 1 match.")).toBeTruthy();
    expect(screen.queryByLabelText("Select matches in src/a.ts")).toBeNull();
  });

  test("replace-all batches every file and reports a conflict with refresh", async () => {
    h.searchWorkspaceContent.mockResolvedValue(twoFiles());
    h.replaceWorkspaceContent.mockResolvedValue({
      results: [{ path: "src/a.ts", status: "conflict" }],
    });
    render(<FileSearchPanel />);
    await contentSearch("foo");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));

    fireEvent.click(screen.getByRole("button", { name: "Replace all" }));
    await act(async () => {});

    expect(h.replaceWorkspaceContent).toHaveBeenCalledWith(
      "default",
      [
        {
          path: "src/a.ts",
          etag: "e1",
          edits: [
            { start: 20, end: 23, replacement: "" },
            { start: 0, end: 3, replacement: "" },
          ],
        },
        {
          path: "src/b.ts",
          etag: "e2",
          edits: [{ start: 0, end: 3, replacement: "" }],
        },
      ],
      expect.objectContaining({ query: "foo" }),
    );
    expect(screen.getByText("File changed on disk.")).toBeTruthy();

    // The conflict's refresh affordance re-runs the current search; fresh
    // results arrive fully selected without outcomes (the refresh counts as
    // a new search, so the review must be re-expanded for the retry).
    h.replaceWorkspaceContent.mockClear();
    h.searchWorkspaceContent.mockResolvedValue(twoFiles());
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await act(async () => {});
    expect(h.searchWorkspaceContent).toHaveBeenLastCalledWith(
      "default",
      "foo",
      expect.objectContaining({ limit: 50 }),
    );
    expect(screen.queryByText("File changed on disk.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(screen.getByLabelText("Select matches in src/a.ts")).toBeTruthy();
  });

  test("a per-file error shows its message without losing the results", async () => {
    h.searchWorkspaceContent.mockResolvedValue(twoFiles());
    h.replaceWorkspaceContent.mockResolvedValue({
      results: [
        {
          path: "src/a.ts",
          status: "error",
          code: "io",
          message: "disk error",
        },
      ],
    });
    render(<FileSearchPanel />);
    await contentSearch("foo");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Replace in src/a.ts" }),
    );
    await act(async () => {});

    expect(screen.getByText("disk error")).toBeTruthy();
    expect(screen.getByText("src/b.ts")).toBeTruthy();
  });

  test("a new search collapses the replace review", async () => {
    h.searchWorkspaceContent.mockResolvedValue(twoFiles());
    render(<FileSearchPanel />);
    await contentSearch("foo");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(screen.getByLabelText(/With/)).toBeTruthy();

    await contentSearch("next");
    expect(screen.queryByLabelText(/With/)).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Replace" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
  });
});

describe("keyboard entry (4.5)", () => {
  function keydown(init: KeyboardEventInit): KeyboardEvent {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    act(() => {
      window.dispatchEvent(event);
    });
    return event;
  }

  beforeEach(() => {
    installGlobalChords();
  });

  test("Ctrl+Shift+F activates the search panel and focuses the query field", () => {
    render(<FileSearchPanel />);

    const event = keydown({ code: "KeyF", ctrlKey: true, shiftKey: true });

    expect(event.defaultPrevented).toBe(true);
    expect(h.activateSidebarPanel).toHaveBeenCalledWith("right", "search");
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(document.activeElement).toBe(queryInput());
  });

  test("the chord selects an existing query so typing replaces it", async () => {
    render(<FileSearchPanel />);
    await contentSearch("kept");
    (queryInput() as HTMLElement).blur();

    keydown({ code: "KeyF", ctrlKey: true, shiftKey: true });
    act(() => {
      vi.advanceTimersByTime(1);
    });

    const input = queryInput();
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("kept".length);
  });

  test("Ctrl+F stays editor-local: no activation, no focus switch", () => {
    render(<FileSearchPanel />);

    const event = keydown({ code: "KeyF", ctrlKey: true });

    expect(event.defaultPrevented).toBe(false);
    expect(h.activateSidebarPanel).not.toHaveBeenCalled();
    expect(document.activeElement).not.toBe(queryInput());
  });
});
