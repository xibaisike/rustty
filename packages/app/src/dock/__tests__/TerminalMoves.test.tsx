import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import {
  closeInstance,
  getSurfaceZonesState,
  hostOfTab,
  openSurface,
  resetSurfaceZonesStoreForTests,
  tabKey,
  zoneActiveInstance,
} from "../controller/SurfaceZonesController";
import { resetZoneDragForTests } from "../controller/ZoneDragController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  EDITOR_SURFACE_ID,
  type InstanceSurfaceId,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";
import { getZoneBody, resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * Tab moves across hosts (design D5): strip drag-out to a zone or the
 * center, the tab menu's host moves, the rail context-menu move, and the
 * cap behavior — each carrying the pane's live DOM (scrollback analog)
 * with it, never remounting. Geometry mirrors the rail drag test: row
 * 300–1700, dock column 700–1300, right zone open.
 */

let mounts = 0;

function TermProbe({ instanceId }: { instanceId: string }) {
  const [marker] = useState(() => ++mounts);
  return (
    <input aria-label={`term ${instanceId}`} defaultValue={`#${marker}`} />
  );
}

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id,
  description: `${id} description`,
  content: () => null,
  position: id === "sessions" ? "left" : undefined,
  defaultZone: id === "sessions" ? undefined : "right",
});

function registerPanels() {
  for (const id of [
    "sessions",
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

const asRect = (left: number, top: number, width: number, height: number) => ({
  left,
  top,
  width,
  height,
  x: left,
  y: top,
  right: left + width,
  bottom: top + height,
  toJSON: () => ({ left, top, width, height }),
});

function stubApis() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      media: "(max-width: 599px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      if (this.getAttribute("data-workspace-row") !== null) {
        return asRect(300, 50, 1400, 800) as DOMRect;
      }
      if (this.getAttribute("data-workspace-dock") !== null) {
        return asRect(700, 50, 600, 800) as DOMRect;
      }
      if (this.getAttribute("data-terminal-strip") !== null) {
        return asRect(700, 50, 600, 30) as DOMRect;
      }
      const zone = this.getAttribute("data-context-zone");
      if (zone === "left") return asRect(300, 50, 400, 800) as DOMRect;
      if (zone === "right") return asRect(1300, 50, 400, 800) as DOMRect;
      if (zone === "bottom") return asRect(700, 650, 600, 200) as DOMRect;
      return asRect(0, 0, 0, 0) as DOMRect;
    },
  );
}

function stubTabRects() {
  [
    ...document.querySelectorAll<HTMLElement>(
      "[data-terminal-tab], [data-zone-tab]",
    ),
  ].forEach((el, i) => {
    el.getBoundingClientRect = () =>
      asRect(700 + i * 160, 50, 150, 28) as DOMRect;
  });
}

/** Drive the dnd-kit sensor (mouse) and the zone gesture (pointermove). */
function dragTabTo(tabKeyAttr: string, target: { x: number; y: number }) {
  const tab = document.querySelector<HTMLElement>(
    `[data-zone-tab="${tabKeyAttr}"]`,
  );
  if (!tab) throw new Error(`no tab ${tabKeyAttr}`);
  const startX = tab.getBoundingClientRect().left + 30;
  fireEvent.mouseDown(tab, { button: 0, clientX: startX, clientY: 64 });
  const path = [
    { x: startX, y: 80 }, // crosses the 8px activation (still inside the strip)
    { x: startX, y: 130 }, // leaves the strip: the host targets show
    target,
  ];
  for (const point of path) {
    fireEvent.mouseMove(tab, { clientX: point.x, clientY: point.y });
    act(() => {
      window.dispatchEvent(
        new MouseEvent("pointermove", {
          clientX: point.x,
          clientY: point.y,
          bubbles: true,
        }),
      );
    });
  }
  fireEvent.mouseUp(tab, { clientX: target.x, clientY: target.y });
  act(() => {
    window.dispatchEvent(
      new MouseEvent("pointerup", {
        clientX: target.x,
        clientY: target.y,
        bubbles: true,
      }),
    );
  });
}

const paneOf = (id: string) =>
  document.querySelector<HTMLElement>(`[data-pane-id="${id}"]`);
const zoneBody = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"] .ttyd-zone__body`,
  );
const centerBody = () => getZoneBody("center") as HTMLElement;
const homeOf = (surfaceId: InstanceSurfaceId, id: string) =>
  hostOfTab(getSurfaceZonesState(), { surfaceId, id });
const centerTabEls = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-zone-tabs="center"] [data-zone-tab]',
    ),
  ].map((el) => el.getAttribute("data-zone-tab"));

async function openMoveMenu(trigger: Element, label: string) {
  fireEvent.contextMenu(trigger);
  const menu = await waitFor(() => {
    const el = document.querySelector('[data-slot="dropdown-menu-content"]');
    if (!el) throw new Error("context menu not open");
    return el as HTMLElement;
  });
  const item = [...menu.querySelectorAll("div,button")]
    .filter((el) => el.textContent === label)
    .at(-1);
  if (!item) throw new Error(`menu item "${label}" missing`);
  fireEvent.click(item);
}

beforeEach(() => {
  mounts = 0;
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetZoneDragForTests();
  localStorage.clear();
  stubApis();
  registerPanels();
  registerPaneContent(TERMINAL_SURFACE_ID, (id) => (
    <TermProbe instanceId={id} />
  ));
  registerPaneContent(EDITOR_SURFACE_ID, (path) => (
    <TermProbe instanceId={path} />
  ));
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetZoneDragForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("tab moves across hosts", () => {
  test("a center tab dragged out to the bottom zone moves the pane's DOM without remount", async () => {
    openSurface(TERMINAL_SURFACE_ID, "s1");
    render(<DockShell />);
    stubTabRects();
    const pane = paneOf("s1");
    const input = pane!.querySelector("input");
    input!.value = "typed scrollback";
    expect(centerBody().contains(pane)).toBe(true);

    // Over the bottom target (the middle of the row, lower half).
    dragTabTo(`${TERMINAL_SURFACE_ID}::s1`, { x: 1000, y: 700 });

    await waitFor(() =>
      expect(homeOf(TERMINAL_SURFACE_ID, "s1")).toBe("bottom"),
    );
    expect(zoneBody("bottom")!.contains(paneOf("s1"))).toBe(true);
    expect(paneOf("s1")).toBe(pane); // same pane node
    expect(pane!.querySelector("input")).toBe(input); // same DOM state
    expect(input!.value).toBe("typed scrollback");
    expect(mounts).toBe(1);
    // The center is empty again (welcome overlay) and its strip lost the tab.
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
    expect(centerTabEls()).toEqual([]);
    // The zone shows it and lists it as a tab.
    expect(zoneActiveInstance(getSurfaceZonesState(), "bottom")?.id).toBe("s1");
    expect(
      zoneBody("bottom")!.parentElement?.querySelector(
        `[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`,
      ),
    ).not.toBeNull();
  });

  test("a tab dragged onto the float card homes in the floating zone", async () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    render(<DockShell />);
    stubTabRects();
    const pane = paneOf("s1");
    expect(zoneBody("bottom")!.contains(pane)).toBe(true);

    // The float card sits over the middle of the workspace row.
    dragTabTo(`${TERMINAL_SURFACE_ID}::s1`, { x: 1000, y: 450 });

    const floating = await waitFor(() => {
      const card = document.querySelector<HTMLElement>(
        '[data-context-zone="float"][data-floating-zone]',
      );
      if (!card) throw new Error("floating zone card missing");
      return card;
    });
    // The tab left the bottom zone (which emptied and closed); the pane moved
    // into the floating card without remounting.
    expect(
      document.querySelector(
        '[data-context-zone="bottom"][data-context-panel-open="true"]',
      ),
    ).toBeNull();
    expect(floating.contains(paneOf("s1"))).toBe(true);
    expect(paneOf("s1")).toBe(pane);
    expect(mounts).toBe(1);
    expect(homeOf(TERMINAL_SURFACE_ID, "s1")).toBe("float");
    expect(
      document.querySelector('[data-context-zone="float"] [data-zone-tab]'),
    ).not.toBeNull();
    // The overlay is gone after the drop.
    expect(document.querySelector("[data-zone-drop]")).toBeNull();
  });

  test("a file tab dragged onto the center target homes there and shows", async () => {
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    render(<DockShell />);
    stubTabRects();
    const pane = paneOf("a.ts");
    expect(zoneBody("right")!.contains(pane)).toBe(true);

    // The center target is the middle of the row, upper half.
    dragTabTo(`${EDITOR_SURFACE_ID}::a.ts`, { x: 1000, y: 300 });

    await waitFor(() =>
      expect(homeOf(EDITOR_SURFACE_ID, "a.ts")).toBe("center"),
    );
    expect(centerBody().contains(paneOf("a.ts"))).toBe(true);
    expect(paneOf("a.ts")).toBe(pane);
    expect(centerTabEls()).toEqual([`${EDITOR_SURFACE_ID}::a.ts`]);
    expect(mounts).toBe(1);
    // The zone strip lost the tab (the zone itself falls forward to its
    // next registered panel); the center's own strip now carries it.
    expect(
      document.querySelector('[data-context-zone="right"] [data-zone-tab]'),
    ).toBeNull();
  });

  test("a tab released outside every target changes nothing", async () => {
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    render(<DockShell />);
    stubTabRects();

    // Left of the workspace row: outside every drop target.
    dragTabTo(`${EDITOR_SURFACE_ID}::a.ts`, { x: 100, y: 300 });

    await waitFor(() =>
      expect(document.querySelector("[data-zone-drop]")).toBeNull(),
    );
    expect(homeOf(EDITOR_SURFACE_ID, "a.ts")).toBe("right");
    expect(
      document.querySelector('[data-context-zone="right"] [data-zone-tab]'),
    ).not.toBeNull();
  });

  test("the tab menu moves a zoned terminal into the floating zone", async () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    render(<DockShell />);
    const pane = paneOf("s1");

    const zoneTab = document.querySelector(
      `[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`,
    )!;
    await openMoveMenu(zoneTab, "Move to floating zone");

    await waitFor(() =>
      expect(homeOf(TERMINAL_SURFACE_ID, "s1")).toBe("float"),
    );
    expect(
      document.querySelector('[data-context-zone="float"][data-floating-zone]'),
    ).not.toBeNull();
    expect(paneOf("s1")).toBe(pane);
    expect(mounts).toBe(1);
  });

  test("the tab menu moves a zoned terminal back to the center, same DOM", async () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    render(<DockShell />);
    const pane = paneOf("s1");
    expect(zoneBody("bottom")!.contains(pane)).toBe(true);

    const zoneTab = document.querySelector(
      `[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`,
    )!;
    await openMoveMenu(zoneTab, "Move to center");

    await waitFor(() =>
      expect(homeOf(TERMINAL_SURFACE_ID, "s1")).toBe("center"),
    );
    expect(paneOf("s1")).toBe(pane);
    expect(centerBody().contains(pane)).toBe(true);
    expect(mounts).toBe(1);
    expect(centerTabEls()).toEqual([`${TERMINAL_SURFACE_ID}::s1`]);
    expect(document.querySelector("[data-welcome-overlay]")).toBeNull();
  });

  test("the rail's terminal entry appears when a terminal is zoned, and its menu moves it", async () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    render(<DockShell />);
    // Content-driven: the rail lists the terminals entry only while one is zoned.
    const railIcon = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(
        ".ttyd-context-rail [aria-label='terminal']",
      );
      if (!el) throw new Error("rail terminal entry missing");
      return el;
    });

    await openMoveMenu(railIcon, "Move to left zone");
    await waitFor(() => expect(homeOf(TERMINAL_SURFACE_ID, "s1")).toBe("left"));
    expect(paneOf("s1")!.closest('[data-context-zone="left"]')).not.toBeNull();
    expect(mounts).toBe(1);
  });

  test("cap behavior: a further terminal joins the zone's strip as a tab, showing one", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    render(<DockShell />);
    const pane1 = paneOf("s1");

    // A second terminal opens into the same region (the drag's end state:
    // homeInstance to a zone that already shows a terminal).
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s2", { home: "bottom" });
    });

    expect(mounts).toBe(2); // s2 mounted; s1 did NOT remount
    expect(paneOf("s1")).toBe(pane1);
    const pane2 = paneOf("s2");
    expect(zoneBody("bottom")!.contains(pane1)).toBe(true);
    expect(zoneBody("bottom")!.contains(pane2)).toBe(true);
    expect(pane1!.dataset.paneVisible).toBe("false");
    expect(pane2!.dataset.paneVisible).toBe("true");
    // Both are tabs of the zone.
    expect(
      document.querySelector(`[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`),
    ).not.toBeNull();
    expect(
      document.querySelector(`[data-zone-tab='${TERMINAL_SURFACE_ID}::s2']`),
    ).not.toBeNull();
    // The center's region is untouched: still just s… none — welcome back.
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
    // Closing the visible tab falls back to the sibling without remounting.
    act(() => {
      closeInstance(TERMINAL_SURFACE_ID, "s2");
    });
    expect(paneOf("s1")).toBe(pane1);
    expect(pane1!.dataset.paneVisible).toBe("true");
    expect(mounts).toBe(2);
  });

  test("composite keys keep same-named tabs of different surfaces apart", () => {
    openSurface(EDITOR_SURFACE_ID, "s1", { home: "right" });
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    render(<DockShell />);
    const state = getSurfaceZonesState();
    expect(state.tabs.right.map((tab) => tabKey(tab))).toEqual([
      `${EDITOR_SURFACE_ID}::s1`,
      `${TERMINAL_SURFACE_ID}::s1`,
    ]);
    expect(
      document.querySelectorAll(`[data-zone-tab='${EDITOR_SURFACE_ID}::s1']`),
    ).toHaveLength(1);
    expect(
      document.querySelectorAll(`[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`),
    ).toHaveLength(1);
  });
});
