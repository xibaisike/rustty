import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
} from "../../models/ThemeCatalogModel";
import { testThemeCatalog } from "../../testkit/themeCatalog";
import { setIconTheme } from "../../theme";
import { ContextPanel } from "../adapters/ZoneFrame";
import { HostTabsRow, instanceLabel } from "../components/surface/HostTabsRow";
import {
  registerPaneContent,
  resetPaneContentForTests,
  SurfacePanes,
} from "../components/surface/SurfacePanes";
import {
  __resetActiveSessionForTests,
  activeSessionApi,
} from "../controller/ActiveSessionController";
import {
  activateSurface,
  getSurfaceZonesState,
  hostOfTab,
  openSurface,
  resetSurfaceZonesStoreForTests,
  zoneActiveInstance,
} from "../controller/SurfaceZonesController";
import { resetZoneDragForTests } from "../controller/ZoneDragController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  DIFF_SURFACE_ID,
  EDITOR_SURFACE_ID,
  NOTEBOOK_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";
import { resetZoneHostsForTests, setZoneBody } from "../zone/zoneHosts";

/**
 * A host's tab strip (surface-zones: multi-instance tabs): one mixed row of
 * files, diffs, and terminals homed in the host — for a zone and for the
 * center alike — with cross-surface reorder, close-and-keep-sibling, label
 * disambiguation across surfaces, and the host-move context menu.
 */

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => <div data-testid={`panel-${id}`}>{id}</div>,
});

let paneMounts = 0;

function EditorProbe({ path }: { path: string }) {
  const [marker] = useState(() => ++paneMounts);
  return <input aria-label={`editor ${path}`} defaultValue={`#${marker}`} />;
}

function registerStripPanels() {
  for (const id of ["info", "files", "search", "git"]) {
    registerSidebarPanel(makePanel(id));
  }
  registerPaneContent(EDITOR_SURFACE_ID, (path) => <EditorProbe path={path} />);
  registerPaneContent(TERMINAL_SURFACE_ID, (id) => (
    <input aria-label={`term ${id}`} />
  ));
}

function renderShell() {
  return render(
    <div data-workspace-row>
      <ContextPanel zone="left" />
      <div data-workspace-dock>
        <HostTabsRow host="center" />
        <div data-center-host="" />
        <ContextPanel zone="bottom" />
      </div>
      <ContextPanel zone="right" />
      <SurfacePanes />
    </div>,
  );
}

const stripTabIds = () =>
  [...document.querySelectorAll<HTMLElement>("[data-zone-tab]")]
    .filter((el) => el.closest('[data-context-zone="right"]'))
    .map((el) => el.getAttribute("data-zone-tab"));

const stripTabIdsOf = (host: string) =>
  [
    ...document.querySelectorAll<HTMLElement>(
      `[data-zone-tabs="${host}"] [data-zone-tab]`,
    ),
  ].map((el) => el.getAttribute("data-zone-tab"));

const centerHostEl = () =>
  document.querySelector<HTMLElement>("[data-center-host]") as HTMLElement;

beforeEach(() => {
  paneMounts = 0;
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetZoneDragForTests();
  __resetActiveSessionForTests();
  localStorage.clear();
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
  registerStripPanels();
  __installThemeCatalogForTests(testThemeCatalog());
});

afterEach(() => {
  cleanup();
  resetPaneContentForTests();
  resetZoneHostsForTests();
  resetSurfaceZonesStoreForTests();
  resetSidebarRegistry();
  resetZoneDragForTests();
  __resetActiveSessionForTests();
  __resetThemeCatalogForTests();
  vi.unstubAllGlobals();
});

describe("instanceLabel disambiguation", () => {
  const tabRef = (surfaceId: typeof EDITOR_SURFACE_ID, id: string) => ({
    surfaceId,
    id,
  });

  test("unique basenames stay bare; shared basenames grow a folder tail", () => {
    const open = [
      tabRef(EDITOR_SURFACE_ID, "docs/note.md"),
      tabRef(EDITOR_SURFACE_ID, "src/a.ts"),
      tabRef(EDITOR_SURFACE_ID, "test/a.ts"),
    ];
    expect(instanceLabel(EDITOR_SURFACE_ID, "docs/note.md", open)).toBe(
      "note.md",
    );
    expect(instanceLabel(EDITOR_SURFACE_ID, "src/a.ts", open)).toBe("src/a.ts");
    expect(instanceLabel(EDITOR_SURFACE_ID, "test/a.ts", open)).toBe(
      "test/a.ts",
    );
  });

  test("deeper same-name siblings disambiguate one segment further", () => {
    const open = [
      tabRef(EDITOR_SURFACE_ID, "src/deep/a.ts"),
      tabRef(EDITOR_SURFACE_ID, "src/ui/a.ts"),
      tabRef(EDITOR_SURFACE_ID, "a.ts"),
    ];
    expect(instanceLabel(EDITOR_SURFACE_ID, "src/deep/a.ts", open)).toBe(
      "deep/a.ts",
    );
    expect(instanceLabel(EDITOR_SURFACE_ID, "src/ui/a.ts", open)).toBe(
      "ui/a.ts",
    );
    expect(instanceLabel(EDITOR_SURFACE_ID, "a.ts", open)).toBe("a.ts");
  });

  test("a diff and a file sharing a basename disambiguate across surfaces", () => {
    const open = [
      tabRef(EDITOR_SURFACE_ID, "src/a.ts"),
      tabRef(DIFF_SURFACE_ID, "test/a.ts"),
    ];
    // Diff ids encode their target; the label still disambiguates by path.
    expect(instanceLabel(EDITOR_SURFACE_ID, "src/a.ts", open)).toBe("src/a.ts");
    // Terminals without a reported cwd label by kind.
    expect(
      instanceLabel(TERMINAL_SURFACE_ID, "s1", [
        ...open,
        tabRef(TERMINAL_SURFACE_ID, "s2"),
      ]),
    ).toBe("terminal");
  });

  test("terminals with a session cwd join the path disambiguation", () => {
    const open = [
      tabRef(TERMINAL_SURFACE_ID, "s1"),
      tabRef(TERMINAL_SURFACE_ID, "s2"),
    ];
    const cwds = { s1: "/work/app", s2: "/play/app" };
    expect(instanceLabel(TERMINAL_SURFACE_ID, "s1", open, cwds)).toBe(
      "work/app",
    );
    expect(instanceLabel(TERMINAL_SURFACE_ID, "s2", open, cwds)).toBe(
      "play/app",
    );
    // A unique cwd basename stays bare.
    expect(
      instanceLabel(TERMINAL_SURFACE_ID, "s1", open, {
        s1: "/work/app",
        s2: "/play/other",
      }),
    ).toBe("app");
  });
});

describe("terminal tab cwd labels", () => {
  test("a terminal tab labels by its session cwd once reported", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    renderShell();
    expect(
      document.querySelector("[aria-label='Close terminal']"),
    ).not.toBeNull();
    act(() => {
      activeSessionApi.publishCwd("s1", "/Users/dev/projects/ttyx");
    });
    expect(document.querySelector("[aria-label='Close ttyx']")).not.toBeNull();
  });

  test("two terminals sharing a cwd basename grow folder tails", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    openSurface(TERMINAL_SURFACE_ID, "s2", { home: "right" });
    act(() => {
      activeSessionApi.publishCwd("s1", "/work/app");
      activeSessionApi.publishCwd("s2", "/play/app");
    });
    renderShell();
    expect(
      document.querySelector("[aria-label='Close work/app']"),
    ).not.toBeNull();
    expect(
      document.querySelector("[aria-label='Close play/app']"),
    ).not.toBeNull();
  });
});

describe("a zone's mixed tab strip", () => {
  test("files, a diff, and a terminal homed in one zone list as one strip", () => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" });
    openSurface(DIFF_SURFACE_ID, "diff-1", { home: "right" });
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    renderShell();
    expect(stripTabIds()).toEqual([
      `${EDITOR_SURFACE_ID}::src/a.ts`,
      `${DIFF_SURFACE_ID}::diff-1`,
      `${TERMINAL_SURFACE_ID}::s1`,
    ]);
    // The newest tab is the zone's visible one; the others stay mounted
    // behind their tabs.
    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe("s1");
    const body = document.querySelector(
      '[data-context-zone="right"] .ttyd-zone__body',
    )!;
    expect(body.querySelector("[data-pane-id='src/a.ts']")).not.toBeNull();
    expect(body.querySelector("[data-pane-id='s1']")).not.toBeNull();
    // A host without tabs renders no strip.
    expect(
      document.querySelector('[data-context-zone="left"] .ttyd-zone-tabs'),
    ).toBeNull();
  });

  test("activating a tab swaps the shown pane without remounting", () => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" });
    openSurface(EDITOR_SURFACE_ID, "src/b.ts", { home: "right" });
    renderShell();
    const paneA = document.querySelector("[data-pane-id='src/a.ts']");
    const inputA = paneA?.querySelector("input");
    inputA!.value = "typed";
    fireEvent.click(
      document.querySelector(
        `[data-zone-tab='${EDITOR_SURFACE_ID}::src/a.ts']`,
      )!,
    );
    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe(
      "src/a.ts",
    );
    expect(document.querySelector("[data-pane-id='src/a.ts']")).toBe(paneA);
    expect((paneA as HTMLElement)?.dataset.paneVisible).toBe("true");
    expect(inputA!.value).toBe("typed");
    expect(paneMounts).toBe(2);
  });

  test("closing one tab keeps the sibling open and shown", () => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" });
    openSurface(EDITOR_SURFACE_ID, "src/b.ts", { home: "right" });
    renderShell();
    const paneB = document.querySelector("[data-pane-id='src/b.ts']");
    const close = document.querySelector("[aria-label='Close b.ts']")!;
    fireEvent.click(close);
    expect(stripTabIds()).toEqual([`${EDITOR_SURFACE_ID}::src/a.ts`]);
    expect(document.querySelector("[data-pane-id='src/b.ts']")).toBeNull();
    expect(
      document
        .querySelector('[data-context-zone="right"] .ttyd-zone__body')!
        .contains(paneB as Node),
    ).toBe(false);
    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe(
      "src/a.ts",
    );
    const paneA = document.querySelector<HTMLElement>(
      "[data-pane-id='src/a.ts']",
    );
    expect(paneA?.dataset.paneVisible).toBe("true");
    expect(paneMounts).toBe(2); // sibling untouched
  });

  test("the strip stays listed behind a panel and returns on a tab click", () => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" });
    renderShell();
    // A panel replaces the visible pane: the strip's tabs remain listed.
    act(() => {
      activateSurface("files");
    });
    let state = getSurfaceZonesState();
    expect(state.zones.right.activeSurface).toBe("files");
    expect(stripTabIds()).toEqual([`${EDITOR_SURFACE_ID}::src/a.ts`]);
    // The pane waits hidden, mounted once.
    const pane = document.querySelector<HTMLElement>(
      "[data-pane-id='src/a.ts']",
    );
    expect(pane?.dataset.paneVisible).toBe("false");
    expect(paneMounts).toBe(1);
    // Clicking the tab returns the zone to it.
    fireEvent.click(
      document.querySelector(
        `[data-zone-tab='${EDITOR_SURFACE_ID}::src/a.ts']`,
      )!,
    );
    state = getSurfaceZonesState();
    expect(state.zones.right.activeSurface).toBe(EDITOR_SURFACE_ID);
    expect(zoneActiveInstance(state, "right")?.id).toBe("src/a.ts");
    expect(pane?.dataset.paneVisible).toBe("true");
    expect(paneMounts).toBe(1);
  });

  test("dragging a terminal tab between two file tabs reorders across surfaces", async () => {
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    openSurface(EDITOR_SURFACE_ID, "b.ts", { home: "right" });
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    renderShell();
    const tabs = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-context-zone="right"] [data-zone-tab]',
      ),
    ];
    tabs.forEach((el, i) => {
      el.getBoundingClientRect = () =>
        ({
          left: 100 + i * 80,
          top: 60,
          width: 76,
          height: 24,
          right: 176 + i * 80,
          bottom: 84,
          x: 100 + i * 80,
          y: 60,
          toJSON: () => ({}),
        }) as DOMRect;
    });
    const [fileA] = tabs;
    // Drag the terminal over the first file; a pointer that stays inside
    // the row must never leave a reorder as a host move. (The move that
    // crosses the sensor's activation distance starts the drag; the one
    // after it carries it.)
    fireEvent.mouseDown(tabs[2], { button: 0, clientX: 260, clientY: 70 });
    fireEvent.mouseMove(tabs[2], { clientX: 262, clientY: 70 });
    fireEvent.mouseMove(fileA, { clientX: 140, clientY: 70 });
    fireEvent.mouseMove(fileA, { clientX: 140, clientY: 70 });
    fireEvent.mouseUp(fileA, { clientX: 140, clientY: 70 });
    await new Promise((resolve) => setTimeout(resolve, 250));
    // No window pointermove left the row: the reorder is the only outcome.
    const state = getSurfaceZonesState();
    expect(stripTabIds()).toEqual([
      `${TERMINAL_SURFACE_ID}::s1`,
      `${EDITOR_SURFACE_ID}::a.ts`,
      `${EDITOR_SURFACE_ID}::b.ts`,
    ]);
    expect(hostOfTab(state, { surfaceId: TERMINAL_SURFACE_ID, id: "s1" })).toBe(
      "right",
    );
    expect(hostOfTab(state, { surfaceId: EDITOR_SURFACE_ID, id: "a.ts" })).toBe(
      "right",
    );
    // The pointer moved with the dragged tab.
    expect(zoneActiveInstance(state, "right")?.id).toBe("s1");
  });
});

describe("the tab context menu", () => {
  test("a file tab's menu moves it to the center, where it shows", async () => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" });
    renderShell();
    act(() => {
      setZoneBody("center", centerHostEl());
    });
    const zoneTab = document.querySelector(
      `[data-zone-tab='${EDITOR_SURFACE_ID}::src/a.ts']`,
    )!;
    fireEvent.contextMenu(zoneTab);
    const menu = await waitFor(() => {
      const el = document.querySelector('[data-slot="dropdown-menu-content"]');
      if (!el) throw new Error("context menu not open");
      return el as HTMLElement;
    });
    const item = [...menu.querySelectorAll("div,button")]
      .filter((el) => el.textContent === "Move to center")
      .at(-1);
    expect(item).not.toBeUndefined();
    fireEvent.click(item!);

    const state = getSurfaceZonesState();
    expect(
      hostOfTab(state, { surfaceId: EDITOR_SURFACE_ID, id: "src/a.ts" }),
    ).toBe("center");
    expect(stripTabIds()).toEqual([]);
    expect(stripTabIdsOf("center")).toEqual([`${EDITOR_SURFACE_ID}::src/a.ts`]);
    // The center host shows the moved pane.
    expect(
      centerHostEl().querySelector("[data-pane-id='src/a.ts']"),
    ).not.toBeNull();
  });

  test("the center strip lists mixed tabs without owning the new-terminal action", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1");
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "center" });
    render(
      <div>
        <HostTabsRow host="center" />
      </div>,
    );
    expect(stripTabIdsOf("center")).toEqual([
      `${TERMINAL_SURFACE_ID}::s1`,
      `${EDITOR_SURFACE_ID}::a.ts`,
    ]);
    expect(document.querySelector('[aria-label="New terminal"]')).toBeNull();
  });
});

describe("HostTabsRow themed tab icons (catalog glyphs)", () => {
  const tabIconSrc = (key: string): string | null =>
    document
      .querySelector(`[data-zone-tab='${key}']`)
      ?.querySelector("img")
      ?.getAttribute("src") ?? null;
  const diffTabIconSrc = (): string | null => {
    const el = [
      ...document.querySelectorAll<HTMLElement>("[data-zone-tab]"),
    ].find((tab) =>
      (tab.getAttribute("data-zone-tab") ?? "").startsWith(
        `${DIFF_SURFACE_ID}::`,
      ),
    );
    return el?.querySelector("img")?.getAttribute("src") ?? null;
  };
  const asset = (themeId: string, glyphId: string) =>
    `/api/appearance/icons/${themeId}/${glyphId}`;

  beforeEach(() => {
    registerPaneContent(NOTEBOOK_SURFACE_ID, (path) => (
      <div data-testid={`notebook-${path}`} />
    ));
  });

  test("editor and notebook tabs carry the theme glyph; terminals the tty mark", () => {
    setIconTheme("webstorm");
    openSurface(EDITOR_SURFACE_ID, "src/app.ts", { home: "right" });
    openSurface(NOTEBOOK_SURFACE_ID, "docs/note.md", { home: "right" });
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    renderShell();

    expect(tabIconSrc(`${EDITOR_SURFACE_ID}::src/app.ts`)).toBe(
      asset("webstorm", "typescript"),
    );
    expect(tabIconSrc(`${NOTEBOOK_SURFACE_ID}::docs/note.md`)).toBe(
      asset("webstorm", "markdown"),
    );
    // The terminal tab carries the kit's tty sprite mark, not a theme glyph.
    const terminalTab = document.querySelector(
      `[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`,
    );
    expect(terminalTab?.querySelector("img")).toBeNull();
    expect(terminalTab?.querySelector("use")?.getAttribute("href")).toBe(
      "#kit-tty",
    );
  });

  test("a decodable diff target gets its file glyph", () => {
    setIconTheme("webstorm");
    const encoded = encodeURIComponent(
      JSON.stringify({
        sessionId: "s",
        cwd: "/",
        path: "src/app.ts",
        source: "unstaged",
      }),
    );
    openSurface(DIFF_SURFACE_ID, encoded, { home: "right" });
    renderShell();
    expect(diffTabIconSrc()).toBe(asset("webstorm", "typescript"));
  });

  test("an opaque diff id falls back to the theme's default file glyph", () => {
    setIconTheme("webstorm");
    openSurface(DIFF_SURFACE_ID, "diff-1", { home: "right" });
    renderShell();
    expect(diffTabIconSrc()).toBe(asset("webstorm", "file"));
  });

  test("a theme switch repaints the tab glyphs", () => {
    setIconTheme("webstorm");
    openSurface(EDITOR_SURFACE_ID, "src/app.ts", { home: "right" });
    renderShell();
    expect(tabIconSrc(`${EDITOR_SURFACE_ID}::src/app.ts`)).toBe(
      asset("webstorm", "typescript"),
    );

    act(() => setIconTheme("symbols"));

    expect(tabIconSrc(`${EDITOR_SURFACE_ID}::src/app.ts`)).toBe(
      asset("symbols", "ts-o"),
    );
  });

  test("without a catalog the kit's generic sprite glyph paints", () => {
    __resetThemeCatalogForTests();
    openSurface(EDITOR_SURFACE_ID, "src/app.ts", { home: "right" });
    renderShell();

    const tab = document.querySelector(
      `[data-zone-tab='${EDITOR_SURFACE_ID}::src/app.ts']`,
    );
    expect(tab?.querySelector("img")).toBeNull();
    expect(tab?.querySelector("use")?.getAttribute("href")).toBe("#kit-file-2");
  });
});
