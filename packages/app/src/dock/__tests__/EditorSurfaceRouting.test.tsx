import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { FileExplorerPanel } from "../../components/filesystem/FileExplorerPanel";
import { FileSearchPanel } from "../../components/filesystem/FileSearchPanel";
import {
  encodeGitDiffTarget,
  GitPanelView,
} from "../../components/git/GitPanel";
import type { GitQuerySnapshot } from "../../components/git/GitQueryStore";
import {
  __resetSearchModeForTests,
  requestSearchMode,
} from "../../files/searchIntents";
import * as fileApi from "../../utils/fileApi";
import { DockShell } from "../components/shell/DockShell";
import { registerPaneContentFactories } from "../components/surface/paneContent";
import { resetPaneContentForTests } from "../components/surface/SurfacePanes";
import {
  activeSurfaceOfZone,
  getSurfaceZonesState,
  openSurface,
  resetSurfaceZonesStoreForTests,
  tabsOfSurface,
  zoneActiveInstance,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  DIFF_SURFACE_ID,
  EDITOR_SURFACE_ID,
} from "../surface/surfaceInstances";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

// The ui-kit monaco seam is testkit-mocked; the panes mount the real
// FileEditor/GitDiffViewer components.
vi.mock(
  "@ttyx/ui-kit/monaco",
  async () => await import("../../testkit/kitMonaco"),
);
vi.mock("../../components/filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

const config = {
  wsBase: "ws://test/ws",
  tokenUrl: "/token",
  clientOptions: {},
  termOptions: {},
  flowControl: {},
} as never;

const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  position,
});

function registerPanels() {
  registerSidebarPanel(makePanel("sessions", "left"));
  for (const id of [
    "info",
    "files",
    "search",
    "git",
    "editor",
    "diff",
    "terminal",
  ]) {
    registerSidebarPanel(makePanel(id));
  }
}

const idsOf = (surfaceId: typeof EDITOR_SURFACE_ID | typeof DIFF_SURFACE_ID) =>
  tabsOfSurface(getSurfaceZonesState(), surfaceId).map((tab) => tab.id);

const fileEntry = (name: string, path: string) => ({
  name,
  path,
  type: "file" as const,
  size: 3,
  mtime: 0,
});

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  vi.restoreAllMocks();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
  registerPanels();
  registerPaneContentFactories(config);
  __resetSearchModeForTests();
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSurfaceZonesStoreForTests();
  vi.unstubAllGlobals();
});

describe("file opening routes to the editor/diff surfaces", () => {
  test("the explorer's activate opens one editor instance per file; reopening focuses", async () => {
    vi.spyOn(fileApi, "fetchFileTree").mockResolvedValue({
      path: "",
      type: "directory",
      entries: [fileEntry("a.ts", "src/a.ts"), fileEntry("b.ts", "src/b.ts")],
      truncated: false,
    } as never);
    const { container } = render(<FileExplorerPanel />);
    const row = (name: string) =>
      waitFor(() => {
        const el = [
          ...container.querySelectorAll<HTMLElement>('[role="treeitem"]'),
        ].find((item) => item.textContent?.includes(name));
        if (!el) throw new Error(`row ${name} missing`);
        return el;
      });

    fireEvent.click(await row("a.ts"));
    expect(idsOf(EDITOR_SURFACE_ID)).toEqual(["src/a.ts"]);
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("editor");

    fireEvent.click(await row("b.ts"));
    expect(idsOf(EDITOR_SURFACE_ID)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe(
      "src/b.ts",
    );

    // Reopening a.ts focuses the existing instance: no duplication.
    const rowA = await row("a.ts");
    fireEvent.click(rowA);
    fireEvent.click(rowA);
    expect(idsOf(EDITOR_SURFACE_ID)).toEqual(["src/a.ts", "src/b.ts"]);
    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe(
      "src/a.ts",
    );
  });

  test("a search-match activation opens the editor surface for that path", async () => {
    vi.spyOn(fileApi, "searchWorkspaceFiles").mockResolvedValue({
      files: [fileEntry("note.md", "docs/note.md")],
      nextCursor: null,
      complete: true,
    } as never);
    // The panel now defaults to content mode (add-workspace-content-search);
    // filename mode is its secondary mode, switched through the mode intent.
    requestSearchMode("filename");
    render(<FileSearchPanel />);
    await userEvent.type(
      screen.getByLabelText("Search workspace files"),
      "note",
    );
    const result = await waitFor(() => {
      const el = [...document.querySelectorAll<HTMLElement>("button")].find(
        (item) => item.textContent?.includes("docs/note.md"),
      );
      if (!el) throw new Error("search result missing");
      return el;
    });
    fireEvent.click(result);
    expect(idsOf(EDITOR_SURFACE_ID)).toEqual(["docs/note.md"]);
    fireEvent.click(result);
    expect(idsOf(EDITOR_SURFACE_ID)).toEqual(["docs/note.md"]); // focused, not duplicated
  });

  test("the git view's diff opening creates one diff instance per target", async () => {
    const snapshot: GitQuerySnapshot = {
      status: "ready",
      refreshing: false,
      error: null,
      refreshError: null,
      data: {
        context: { state: "ready", repository: "repo", head: "main" },
        changes: {
          clean: false,
          truncated: false,
          entries: [{ path: "src/a.ts", oldPath: null, states: ["unstaged"] }],
        },
        branches: { truncated: false, branches: [] },
        stashes: { entries: [], truncated: false },
        tags: { tags: [], truncated: false },
      },
    };
    const context = { sessionId: "s1", cwd: "/repo" };
    const { container } = render(
      <GitPanelView
        snapshot={snapshot}
        requestContext={context}
        watchAvailable
        onRefresh={vi.fn()}
        onStash={vi.fn().mockResolvedValue(undefined)}
        onBranch={vi.fn().mockResolvedValue(undefined)}
        onChanges={vi.fn().mockResolvedValue(undefined)}
      />,
    );
    const row = await waitFor(() => {
      const rows = [
        ...container.querySelectorAll<HTMLElement>('[role="treeitem"]'),
      ].filter((item) => item.textContent?.includes("a.ts"));
      const el = rows.at(-1);
      if (!el) throw new Error("change row missing");
      return el;
    });
    fireEvent.click(row);
    const target = encodeGitDiffTarget({
      ...context,
      path: "src/a.ts",
      source: "unstaged",
    });
    expect(idsOf(DIFF_SURFACE_ID)).toEqual([target]);
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("diff");
    fireEvent.click(row);
    expect(idsOf(DIFF_SURFACE_ID)).toEqual([target]); // one instance, refocused
  });

  test("a failed text load surfaces the structured error inside the editor pane", async () => {
    render(<DockShell />);
    const err = new fileApi.FileApiError(413, {
      error: "oversized",
      message: "file too large for the text endpoint",
      path: "big.bin",
    });
    vi.spyOn(fileApi, "fetchFileText").mockRejectedValue(err);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "big.bin");
    });
    const pane = await waitFor(() => {
      const el = document.querySelector("[data-pane-surface='editor']");
      if (!el) throw new Error("editor pane missing");
      return el as HTMLElement;
    });
    await waitFor(() =>
      expect(pane.textContent).toContain("Unable to open big.bin"),
    );
    expect(pane.textContent).toContain("too large");
    expect(pane.querySelector("a[download]")).not.toBeNull();
  });
});
