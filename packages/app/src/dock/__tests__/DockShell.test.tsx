import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { installGlobalChords } from "../../hotkeys/globalChords";
import { __resetHotkeysForTests, setChord } from "../../hotkeys/store";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../models/LspCatalogModel";
import { __resetLspStatusForTests } from "../../models/LspStatusModel";
import type { LspServer } from "../../utils/lspApi";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import { resetRailPeekForTests } from "../controller/RailPeekController";
import {
  activeSurfaceOfZone,
  closeInstance,
  getSurfaceZonesState,
  homeInstance,
  hostTabs,
  moveSurfaceToZone,
  openSurface,
  resetSurfaceZonesStoreForTests,
  toggleSurface,
  toggleZoneExpanded,
  zoneActiveInstance,
} from "../controller/SurfaceZonesController";
import { activateSidebarPanel } from "../sidebarActions";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  EDITOR_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";
import { getZoneBody, resetZoneHostsForTests } from "../zone/zoneHosts";

const Panel =
  ({ id }: { id: string }) =>
  () => <div data-testid={`panel-${id}`}>{id} panel</div>;

const makePanel = (
  id: string,
  position?: "left" | "right",
): SidebarPanelDef => ({
  id,
  icon: <span>{id}-icon</span>,
  label: id,
  content: Panel({ id }),
  position,
});

/** jsdom lacks matchMedia/ResizeObserver; stub both before each mount. */
let mqlListener: ((e: { matches: boolean }) => void) | null = null;
let resizeObserverTargets: Element[] = [];

function stubBrowserApis() {
  mqlListener = null;
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      media: "(max-width: 599px)",
      addEventListener: (_: string, cb: (e: { matches: boolean }) => void) => {
        mqlListener = cb;
      },
      removeEventListener: () => {
        mqlListener = null;
      },
    })),
  });
  class ResizeObserverStub {
    observe(target: Element) {
      resizeObserverTargets.push(target);
    }
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
}

beforeEach(() => {
  stubBrowserApis();
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  // The rail peek model is a shared singleton: every mount starts from a
  // clean one. The sidebar peek is per-mount state now (the kit hook).
  resetRailPeekForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  __resetHotkeysForTests();
  __resetLspStatusForTests();
  resizeObserverTargets = [];
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  __resetLspCatalogForTests();
  __resetLspStatusForTests();
  vi.unstubAllGlobals();
});

function registerDefaultPanels() {
  registerSidebarPanel(makePanel("workspace", "left"));
  registerSidebarPanel(makePanel("info", "right"));
  registerSidebarPanel(makePanel("files", "right"));
  registerSidebarPanel(makePanel("git", "right"));
}

/** Dispatch a window keydown inside act() so React flushes the update. */
/** The catalog's `Mod`: Cmd on macOS, Control elsewhere. */
const MOD = /mac/i.test(navigator.userAgent)
  ? ({ metaKey: true } as const)
  : ({ ctrlKey: true } as const);

function keyCode(key: string): string {
  if (/^[a-zA-Z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return key;
}

function pressKey(
  key: string,
  mods: {
    ctrlKey?: boolean;
    metaKey?: boolean;
    altKey?: boolean;
    shiftKey?: boolean;
  },
  code: string = keyCode(key),
) {
  const event = new KeyboardEvent("keydown", {
    key,
    code,
    cancelable: true,
    ...mods,
  });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
}

/** Mod+Shift+<key>: the catalog's shifted chords (search, palette, ext panels). */
function pressShiftKey(key: string) {
  const mods = { ...MOD, shiftKey: true };
  return pressKey(key.toUpperCase(), mods);
}

function rails(container: HTMLElement) {
  return {
    left: container.querySelector("[data-session-sidebar]") as HTMLElement,
    right: container.querySelector(".ttyd-context-rail") as HTMLElement,
  };
}

const zoneAside = (container: HTMLElement, zone: string) =>
  container.querySelector(`[data-context-zone="${zone}"]`) as HTMLElement;

describe("DockShell zone layout", () => {
  test("seats the workspace row between the sessions bar and the context rail", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);

    const row = container.querySelector("[data-workspace-row]") as HTMLElement;
    expect(row).not.toBeNull();
    // [session sidebar][center column][context rail: right zone]
    expect(container.querySelector("[data-session-sidebar]")).not.toBeNull();
    const dockColumn = row.querySelector("[data-workspace-dock]");
    expect(dockColumn).not.toBeNull();
    expect(dockColumn!.querySelector("[data-terminal-strip]")).not.toBeNull();
    expect(dockColumn!.querySelector("[data-center-host]")).not.toBeNull();
    expect(
      dockColumn!.querySelector('[data-context-zone="bottom"]'),
    ).not.toBeNull();
    expect(row.querySelector('[data-context-zone="right"]')).not.toBeNull();
    expect(container.querySelector(".ttyd-context-rail")).not.toBeNull();
    // The right zone is the rail's column, not a card beside it: the panel and
    // the icon strip share one edge (contextPanelRail.scss fuses it).
    const railColumn = container.querySelector(
      ".ttyd-context-column",
    ) as HTMLElement;
    expect(railColumn).not.toBeNull();
    expect(
      railColumn.contains(row.querySelector('[data-context-zone="right"]')),
    ).toBe(true);

    // The rail lists the registered surfaces.
    const { right } = rails(container);
    for (const name of ["info", "files", "git"]) {
      expect(right.querySelector(`[aria-label="${name}"]`)).not.toBeNull();
    }
  });

  test("the center registers its body as a pane host; the legacy dock container takes no fit observer", () => {
    registerDefaultPanels();
    render(<DockShell />);
    // Terminals fit by observing their own host now (design D5): the dock
    // container is not a ResizeObserver target anymore.
    expect(
      resizeObserverTargets.some((target) =>
        target.className.includes("ttyd-dock-container"),
      ),
    ).toBe(false);
    // The center host element is registered for panes.
    expect(getZoneBody("center")).not.toBeNull();
  });

  test("the right zone hosts the default surface on a fresh profile; closed zones take no space", () => {
    registerDefaultPanels();
    const { container, getByTestId } = render(<DockShell />);

    expect(getByTestId("panel-info")).not.toBeNull();
    const right = zoneAside(container, "right");
    expect(right.getAttribute("data-context-panel-open")).toBe("true");

    for (const zone of ["bottom"]) {
      const aside = zoneAside(container, zone);
      expect(aside.getAttribute("data-context-panel-open")).toBe("false");
      expect(aside.querySelector("[data-testid]")).toBeNull();
    }
  });

  test("both zones can host a surface", () => {
    registerDefaultPanels();
    const { container, getByTestId } = render(<DockShell />);

    // Drive moves through the store (drag-out and menu moves arrive in
    // section 4); every zone opens on its surface.
    act(() => moveSurfaceToZone("files", "bottom"));
    expect(
      zoneAside(container, "bottom").contains(getByTestId("panel-files")),
    ).toBe(true);
    expect(
      zoneAside(container, "right").contains(getByTestId("panel-info")),
    ).toBe(true);
  });

  test("activating a different surface in a zone swaps its content", () => {
    registerDefaultPanels();
    const { container, getByTestId, queryByTestId } = render(<DockShell />);

    act(() => activateSidebarPanel("right", "files"));
    expect(queryByTestId("panel-info")).toBeNull();
    expect(getByTestId("panel-files")).not.toBeNull();
    expect(
      zoneAside(container, "right").contains(getByTestId("panel-files")),
    ).toBe(true);
  });

  test("closing a zone unmounts its surface cleanly", () => {
    registerDefaultPanels();
    const { container, queryByTestId } = render(<DockShell />);

    pressKey("j", { ctrlKey: true });
    expect(queryByTestId("panel-info")).toBeNull();
    expect(
      zoneAside(container, "right").querySelector("[data-testid]"),
    ).toBeNull();
  });
});

describe("DockShell zone toggling", () => {
  test("clicking the lit icon of the right zone's surface closes only the right zone", () => {
    registerDefaultPanels();
    const { container, getByTestId, queryByTestId } = render(<DockShell />);
    const { right } = rails(container);

    fireEvent.click(
      right.querySelector('[aria-label="info"]') as HTMLButtonElement,
    );
    expect(queryByTestId("panel-info")).toBeNull();
    expect(getByTestId("panel-workspace")).toBeTruthy();
    // The session sidebar is untouched by the zone close.
    expect(
      container
        .querySelector("[data-session-sidebar]")!
        .getAttribute("data-session-sidebar-open"),
    ).toBe("true");
  });

  test("Ctrl/Cmd+J toggles the right zone and restores its most recently active surface", () => {
    registerDefaultPanels();
    const { container, getByTestId, queryByTestId } = render(<DockShell />);

    // Make git the zone's most recently active surface…
    fireEvent.click(
      rails(container).right.querySelector(
        '[aria-label="git"]',
      ) as HTMLButtonElement,
    );
    expect(getByTestId("panel-git")).toBeTruthy();

    const collapse = pressKey("j", { ctrlKey: true });
    expect(collapse.defaultPrevented).toBe(true);
    expect(queryByTestId("panel-git")).toBeNull();

    pressKey("J", MOD);
    expect(getByTestId("panel-git")).toBeTruthy();
    expect(
      zoneAside(container, "right").getAttribute("data-context-panel-open"),
    ).toBe("true");
  });

  test("Ctrl/Cmd+Shift+U toggles a rail-hidden bottom panel, which takes no rail icon", () => {
    installGlobalChords();
    registerDefaultPanels();
    registerSidebarPanel({
      ...makePanel("output"),
      defaultZone: "bottom",
      hiddenFromRail: true,
    });
    const { container, getByTestId, queryByTestId } = render(<DockShell />);
    const { right } = rails(container);
    expect(right.querySelector('[aria-label="output"]')).toBeNull();

    const open = pressShiftKey("u");
    expect(open.defaultPrevented).toBe(true);
    expect(getByTestId("panel-output")).toBeTruthy();
    expect(
      zoneAside(container, "bottom").contains(getByTestId("panel-output")),
    ).toBe(true);

    pressShiftKey("u");
    expect(queryByTestId("panel-output")).toBeNull();
    expect(
      zoneAside(container, "bottom").getAttribute("data-context-panel-open"),
    ).toBe("false");
  });

  test("Ctrl/Cmd+Shift+X switches the bottom zone to extension views and toggles it closed", () => {
    installGlobalChords();
    registerDefaultPanels();
    for (const id of ["output", "ext-views"]) {
      registerSidebarPanel({
        ...makePanel(id),
        defaultZone: "bottom",
        hiddenFromRail: true,
      });
    }
    const { container, getByTestId, queryByTestId } = render(<DockShell />);
    const { right } = rails(container);

    pressShiftKey("u");
    expect(getByTestId("panel-output")).toBeTruthy();

    // The zone lists its rail-hidden panels as tabs; the shown one is selected.
    const panelTab = (id: string) =>
      zoneAside(container, "bottom").querySelector(
        `[data-zone-panel-tab="${id}"]`,
      );
    expect(panelTab("output")?.getAttribute("aria-selected")).toBe("true");
    expect(panelTab("ext-views")).not.toBeNull();
    expect(right.querySelector('[aria-label="ext-views"]')).toBeNull();

    // Both surfaces share the bottom zone: the chord swaps the shown one.
    pressShiftKey("x");
    expect(queryByTestId("panel-output")).toBeNull();
    expect(
      zoneAside(container, "bottom").contains(getByTestId("panel-ext-views")),
    ).toBe(true);
    expect(panelTab("ext-views")?.getAttribute("aria-selected")).toBe("true");

    fireEvent.click(panelTab("output") as HTMLElement);
    expect(getByTestId("panel-output")).toBeTruthy();
    expect(queryByTestId("panel-ext-views")).toBeNull();

    pressShiftKey("u");
    expect(queryByTestId("panel-ext-views")).toBeNull();
    expect(
      zoneAside(container, "bottom").getAttribute("data-context-panel-open"),
    ).toBe("false");
  });

  test("Ctrl/Cmd+B toggles only the session sidebar", () => {
    registerDefaultPanels();
    const { container, getByTestId } = render(<DockShell />);

    const sidebarEl = () =>
      container.querySelector("[data-session-sidebar]") as HTMLElement;
    expect(sidebarEl().dataset.sessionSidebarOpen).toBe("true");

    pressKey("b", { ctrlKey: true });
    expect(sidebarEl().dataset.sessionSidebarOpen).toBe("false");
    // Collapsed keeps the content mounted (design D4): the panel is gone
    // from interaction, not from the DOM.
    expect(getByTestId("panel-workspace")).toBeTruthy();
    expect(sidebarEl().querySelector("aside")?.hasAttribute("inert")).toBe(
      true,
    );
    // The right zone is untouched.
    expect(zoneAside(container, "right").dataset.contextPanelOpen).toBe("true");

    pressKey("B", MOD);
    expect(sidebarEl().dataset.sessionSidebarOpen).toBe("true");
    expect(sidebarEl().querySelector("aside")?.hasAttribute("inert")).toBe(
      false,
    );
  });

  test("a rebound chord fires from Control and the old default stops working", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);
    const sidebar = () =>
      container.querySelector("[data-session-sidebar]") as HTMLElement;

    setChord("sidebar.toggle", {
      code: "KeyK",
      meta: false,
      ctrl: true,
      alt: true,
      shift: false,
    });

    const rebound = pressKey("k", { ctrlKey: true, altKey: true });
    expect(rebound.defaultPrevented).toBe(true);
    expect(sidebar().dataset.sessionSidebarOpen).toBe("false");

    pressKey("k", { ctrlKey: true, altKey: true });
    expect(sidebar().dataset.sessionSidebarOpen).toBe("true");

    // The unbound default chord no longer toggles anything.
    pressKey("b", { ctrlKey: true });
    expect(sidebar().dataset.sessionSidebarOpen).toBe("true");
  });

  test("the control cluster toggles the sidebar and never re-mounts", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);
    const cluster = () =>
      container.querySelector("[data-control-cluster]") as HTMLElement;
    const firstNode = cluster();
    expect(firstNode).not.toBeNull();

    fireEvent.click(
      screen.getByRole("button", { name: "Toggle session sidebar" }),
    );
    expect(
      (container.querySelector("[data-session-sidebar]") as HTMLElement).dataset
        .sessionSidebarOpen,
    ).toBe("false");

    // The buttons stayed put: same cluster node, before and after the
    // sidebar's collapse and reopen (the panels slide under a fixed
    // cluster — design D2). The cluster is an overlay sibling, never a
    // child of the column it overlays.
    expect(firstNode.closest("[data-session-sidebar]")).toBeNull();
    pressKey("b", { ctrlKey: true });
    expect(cluster()).toBe(firstNode);

    const railFooter = container.querySelector(".ttyd-context-rail__foot");
    expect(
      railFooter?.contains(screen.getByRole("button", { name: "Settings" })),
    ).toBe(true);
    expect(
      railFooter?.contains(
        screen.getByRole("button", { name: /Switch to .* theme/ }),
      ),
    ).toBe(true);
  });

  test("the work area reserves the cluster's footprint when the sidebar closes", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);
    const shell = () => container.querySelector(".ttyd-shell") as HTMLElement;

    // Open: the cluster overlays the sidebar's own reserved strip, so the
    // work area reserves nothing.
    expect(shell().dataset.clusterReserve).toBeUndefined();

    // Collapsed, the terminal strip is the row at the start-top corner.
    pressKey("b", { ctrlKey: true });
    expect(shell().dataset.clusterReserve).toBe("strip");

    act(() => moveSurfaceToZone("files", "right"));
    expect(shell().dataset.clusterReserve).toBe("strip");

    // Expanded, the right zone floats over the whole row and reaches the
    // corner the tabs no longer can, so its header pays instead.
    act(() => toggleZoneExpanded("right"));
    expect(shell().dataset.clusterReserve).toBe("overlay");

    // Docked again it starts further along the row: the tabs pay again.
    act(() => toggleZoneExpanded("right"));
    expect(shell().dataset.clusterReserve).toBe("strip");

    // The bottom zone covers its column from the start edge the same way.
    act(() => moveSurfaceToZone("files", "bottom"));
    act(() => toggleZoneExpanded("bottom"));
    expect(shell().dataset.clusterReserve).toBe("overlay");

    act(() => toggleZoneExpanded("bottom"));
    expect(shell().dataset.clusterReserve).toBe("strip");

    // The sidebar open again covers the corner itself.
    pressKey("b", { ctrlKey: true });
    expect(shell().dataset.clusterReserve).toBeUndefined();
  });

  test("a left panel request opens the collapsed sidebar", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);
    pressKey("b", { ctrlKey: true });

    act(() => activateSidebarPanel("left", "workspace"));
    expect(
      (container.querySelector("[data-session-sidebar]") as HTMLElement).dataset
        .sessionSidebarOpen,
    ).toBe("true");
  });

  test("zone arrangement persists across a reload, beside the sidebar's state", () => {
    registerDefaultPanels();
    const first = render(<DockShell />);
    // git active in the right zone; sidebar collapsed.
    fireEvent.click(
      rails(first.container).right.querySelector(
        '[aria-label="git"]',
      ) as HTMLButtonElement,
    );
    pressKey("b", { ctrlKey: true });
    first.unmount();

    // A reload: fresh registry, fresh store; hydration reads the keys.
    registerDefaultPanels();
    resetSurfaceZonesStoreForTests();
    const second = render(<DockShell />);
    expect(second.getByTestId("panel-git")).toBeTruthy();
    expect(
      (second.container.querySelector("[data-session-sidebar]") as HTMLElement)
        .dataset.sessionSidebarOpen,
    ).toBe("false");
    // The sidebar state persisted as open/width, not as a legacy id.
    expect(
      JSON.parse(localStorage.getItem("ttyd-sidebar-active")!),
    ).toMatchObject({
      leftOpen: false,
    });
    expect(
      JSON.parse(localStorage.getItem("ttyd-surface-zones")!).zones.right
        .activeSurface,
    ).toBe("git");
  });

  test("the legacy right-side panel id seeds the right zone on first load", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ left: "workspace", right: "files" }),
    );
    registerDefaultPanels();
    const { getByTestId, queryByTestId } = render(<DockShell />);
    expect(getByTestId("panel-files")).toBeTruthy();
    expect(queryByTestId("panel-info")).toBeNull();
  });

  test("toggling the zone's active surface off closes the zone instead of emptying it", () => {
    registerDefaultPanels();
    const { getByTestId, queryByTestId } = render(<DockShell />);
    expect(getByTestId("panel-info")).toBeTruthy();

    // Toggling the surface the zone is showing leaves nothing placed there,
    // so the zone closes rather than showing an empty frame.
    act(() => toggleSurface("info"));

    expect(queryByTestId("panel-info")).toBeNull();
    expect(getSurfaceZonesState().zones.right.isOpen).toBe(false);
  });

  test("the rail toggle reopens a hidden surface in its own zone", () => {
    registerDefaultPanels();
    const { getByTestId, queryByTestId } = render(<DockShell />);
    act(() => toggleSurface("info"));
    expect(queryByTestId("panel-info")).toBeNull();

    act(() => toggleSurface("info"));
    expect(getByTestId("panel-info")).toBeTruthy();
    expect(getSurfaceZonesState().zones.right.isOpen).toBe(true);
  });
});

describe("DockShell sidebar action requests", () => {
  test("activates the requested surface in its zone without touching the sessions bar", () => {
    registerDefaultPanels();
    const { queryByTestId, getByTestId } = render(<DockShell />);

    act(() => activateSidebarPanel("right", "files"));
    expect(getByTestId("panel-files")).toBeTruthy();
    expect(getByTestId("panel-workspace")).toBeTruthy();
    expect(queryByTestId("panel-info")).toBeNull();
  });

  test("the Info→git request surfaces git in whatever zone git is homed in", () => {
    // No dock-era path remains: the request resolves through the zone store.
    registerDefaultPanels();
    const { container, getByTestId } = render(<DockShell />);
    act(() => moveSurfaceToZone("git", "bottom"));
    // The Info panel's change-counts row asks for the git panel; it lands in
    // git's current zone (bottom), not the side the request names.
    act(() => activateSidebarPanel("right", "git"));
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "bottom")).toBe("git");
    const gitInBottom = container
      .querySelector('[data-context-zone="bottom"]')!
      .contains(getByTestId("panel-git"));
    expect(gitInBottom).toBe(true);
    // The right zone keeps its own surface.
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("info");
  });

  test("opens a closed zone for the requested surface and it becomes the restored surface", () => {
    registerDefaultPanels();
    const { getByTestId } = render(<DockShell />);
    pressKey("j", { ctrlKey: true }); // close the right zone

    act(() => activateSidebarPanel("right", "files"));
    expect(getByTestId("panel-files")).toBeTruthy();

    // Close and toggle back: files is the remembered surface.
    pressKey("j", { ctrlKey: true });
    pressKey("j", { ctrlKey: true });
    expect(getByTestId("panel-files")).toBeTruthy();
  });

  test("drops requests for ids that are not surfaces on the right", () => {
    registerDefaultPanels();
    const { queryByTestId, getByTestId } = render(<DockShell />);

    act(() => activateSidebarPanel("right", "workspace"));
    expect(getByTestId("panel-info")).toBeTruthy();
    expect(queryByTestId("panel-files")).toBeNull();

    act(() => activateSidebarPanel("left", "nope"));
    expect(getByTestId("panel-workspace")).toBeTruthy();
  });
});

describe("DockShell digit surface switching", () => {
  function registerRightThree() {
    registerSidebarPanel(makePanel("workspace", "left"));
    registerSidebarPanel(makePanel("info", "right"));
    registerSidebarPanel(makePanel("files", "right"));
    registerSidebarPanel(makePanel("git", "right"));
  }

  function releaseKey(key: string) {
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keyup", { key }));
    });
  }

  function numberChips(container: HTMLElement) {
    return [...container.querySelectorAll(".ttyd-context-rail__number")].map(
      (el) => el.textContent,
    );
  }

  test("Ctrl/Cmd+3 activates the third visible surface in its zone", () => {
    registerRightThree();
    const { getByTestId, queryByTestId } = render(<DockShell />);
    expect(getByTestId("panel-info")).toBeTruthy();

    const chord = pressKey("3", { ctrlKey: true });

    expect(getByTestId("panel-git")).toBeTruthy();
    expect(queryByTestId("panel-info")).toBeNull();
    // The chord is claimed at capture phase.
    expect(chord.defaultPrevented).toBe(true);
  });

  test("Ctrl/Cmd+2 opens the second visible surface's zone with it active", () => {
    registerRightThree();
    const { container, getByTestId } = render(<DockShell />);

    // Close the right zone: the digit must reopen it on the surface.
    pressKey("j", { ctrlKey: true });
    expect(
      zoneAside(container, "right").getAttribute("data-context-panel-open"),
    ).toBe("false");

    pressKey("2", MOD);

    const files = getByTestId("panel-files");
    expect(files).toBeTruthy();
    expect(zoneAside(container, "right").contains(files)).toBe(true);
    expect(
      zoneAside(container, "right").getAttribute("data-context-panel-open"),
    ).toBe("true");
  });

  test("hidden surfaces shift the digit mapping", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({
        left: null,
        right: "info",
        rightOrder: [],
        rightHidden: ["files"],
      }),
    );
    registerRightThree();
    const { getByTestId } = render(<DockShell />);

    // Visible rail order is [info, git]; digit 2 must reach git, not files.
    pressKey("2", MOD);

    expect(getByTestId("panel-git")).toBeTruthy();
  });

  test("Mod+digit activates the Nth tab of the focused host", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
      openSurface(TERMINAL_SURFACE_ID, "s2");
    });
    // A press inside the center makes it the focused host.
    act(() => {
      fireEvent.pointerDown(paneEl("s2")!);
    });

    pressKey("1", MOD);

    expect(tabEl("s1")?.getAttribute("aria-selected")).toBe("true");
    expect(paneEl("s1")!.dataset.paneVisible).toBe("true");
  });

  test("Mod+digit switches the focused zone's tabs", () => {
    registerDefaultPanels();
    registerSidebarPanel(makePanel("editor", "right"));
    registerPaneContent(EDITOR_SURFACE_ID, (path) => (
      <TermProbe instanceId={path} />
    ));
    const { container } = render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
      openSurface(EDITOR_SURFACE_ID, "b.ts", { home: "right" });
    });
    const right = zoneAside(container, "right");
    act(() => {
      fireEvent.pointerDown(right);
    });

    pressKey("1", MOD);

    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe(
      "a.ts",
    );
  });

  test("a focused host with tabs owns its digits; out-of-range positions stop there", () => {
    registerRightThree();
    registerTerminalProbe();
    const { getByTestId } = render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
    });
    // The center holds one tab: digit 2 addresses the center, not the rail.
    act(() => {
      fireEvent.pointerDown(paneEl("s1")!);
    });

    pressKey("2", MOD);

    expect(getByTestId("panel-info")).toBeTruthy();
  });

  test("a focused host without tabs leaves the digits to the rail order", () => {
    registerRightThree();
    const { container, getByTestId } = render(<DockShell />);
    // The right zone shows a panel, not a strip: it has no tabs to count.
    act(() => {
      fireEvent.pointerDown(zoneAside(container, "right"));
    });

    pressKey("2", MOD);

    expect(getByTestId("panel-files")).toBeTruthy();
  });

  test("holding the modifier reveals order numbers; a digit consumes them", () => {
    vi.useFakeTimers();
    try {
      registerRightThree();
      const { container, getByTestId } = render(<DockShell />);

      // Press-and-hold Ctrl…
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Control",
            code: "ControlLeft",
            ctrlKey: true,
          }),
        );
      });
      expect(numberChips(container)).toEqual([]);
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(numberChips(container)).toEqual(["1", "2", "3"]);

      // A digit while armed: switches surfaces and consumes the reveal.
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "2",
            code: "Digit2",
            ctrlKey: true,
          }),
        );
      });
      expect(getByTestId("panel-files")).toBeTruthy();
      expect(numberChips(container)).toEqual([]);

      // Still holding does not bring the numbers back…
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(numberChips(container)).toEqual([]);

      // …releasing the modifier disarms, and a fresh hold re-arms.
      releaseKey("Control");
      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Control",
            code: "ControlLeft",
            ctrlKey: true,
          }),
        );
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(numberChips(container)).toEqual(["1", "2", "3"]);

      // Releasing the modifier hides them again.
      releaseKey("Control");
      expect(numberChips(container)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("window blur dismisses the number reveal", () => {
    vi.useFakeTimers();
    try {
      registerRightThree();
      const { container } = render(<DockShell />);

      act(() => {
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: "Control",
            code: "ControlLeft",
            ctrlKey: true,
          }),
        );
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(numberChips(container)).toEqual(["1", "2", "3"]);

      act(() => {
        window.dispatchEvent(new Event("blur"));
      });
      expect(numberChips(container)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  test("Mod+digit hands focus back to the activated tab's last focused element", async () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
      openSurface(TERMINAL_SURFACE_ID, "s2");
    });

    const input1 = paneEl("s1")!.querySelector("input") as HTMLInputElement;
    const input2 = paneEl("s2")!.querySelector("input") as HTMLInputElement;

    // Each tab remembers where focus last was inside it.
    act(() => input1.focus());
    act(() => input2.focus());
    // Hiding the outgoing pane drops focus to the body, as the browser does.
    act(() => (document.activeElement as HTMLElement).blur());

    // Focusing the content made the center the focused host, so the digit
    // switches the center's tabs.
    pressKey("1", MOD);
    // Flush the requestAnimationFrame that restores focus.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(document.activeElement).toBe(input1);
  });
});

describe("DockShell narrow viewport", () => {
  function renderNarrow() {
    registerDefaultPanels();
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 500,
    });
    return render(<DockShell />);
  }

  afterEach(() => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1024,
    });
  });

  test("the overlay hosts a zone's active surface", () => {
    const { container, getByTestId, queryByTestId, getByLabelText } =
      renderNarrow();

    // Collapse the sessions bar so only the right zone has something to
    // show.
    pressKey("b", { ctrlKey: true });
    expect(queryByTestId("panel-workspace")).toBeNull();

    fireEvent.click(getByLabelText("Toggle sidebar"));

    const overlay = container.querySelector(".ttyd-sidebar-overlay");
    expect(overlay).not.toBeNull();
    expect(overlay!.classList.contains("ttyd-sidebar-overlay--right")).toBe(
      true,
    );
    expect(getByTestId("panel-info")).toBeTruthy();
    expect(queryByTestId("panel-workspace")).toBeNull();
  });

  test("the overlay prefers the sessions bar the user just used", () => {
    const { container, getByTestId } = renderNarrow();

    fireEvent.click(container.querySelector(".ttyd-hamburger") as HTMLElement);
    // Left rail is open by default, so the overlay hosts sessions.
    expect(getByTestId("panel-workspace")).toBeTruthy();
  });

  test("the rail hides; its surfaces become pills that drive the drawer", () => {
    const { container, getByTestId, queryByTestId } = renderNarrow();

    // No rail strip in narrow — the surfaces live in the bottom bar.
    expect(container.querySelector(".ttyd-context-rail")).toBeNull();
    const pill = (id: string) =>
      container.querySelector(`[data-floating-pill="surface:${id}"]`);
    expect(pill("info")).not.toBeNull();
    expect(pill("files")).not.toBeNull();
    expect(pill("git")).not.toBeNull();
    // The rail foot's controls keep a seat without the rail.
    const actions = container.querySelector(".ttyd-narrow-actions");
    expect(actions).not.toBeNull();
    expect(
      actions!.querySelector('[aria-label="New terminal"]'),
    ).not.toBeNull();

    // Tapping a pill opens the drawer on that surface.
    fireEvent.click(pill("files")!);
    expect(getByTestId("panel-files")).toBeTruthy();
    expect(
      container.querySelector(".ttyd-sidebar-overlay--right"),
    ).not.toBeNull();

    // Another pill switches the drawer's surface.
    fireEvent.click(pill("git")!);
    expect(getByTestId("panel-git")).toBeTruthy();
    expect(queryByTestId("panel-files")).toBeNull();

    // Tapping the shown surface's pill again puts the drawer away.
    fireEvent.click(pill("git")!);
    expect(container.querySelector(".ttyd-sidebar-overlay")).toBeNull();
    expect(queryByTestId("panel-git")).toBeNull();
  });

  test("widening dismisses the overlay with zone state restored as it was", () => {
    const { container, getByTestId, getByLabelText, queryByTestId } =
      renderNarrow();

    fireEvent.click(getByLabelText("Toggle sidebar"));
    expect(getByTestId("panel-workspace")).toBeTruthy();

    // Simulate widening past the breakpoint.
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1024,
    });
    act(() => mqlListener?.({ matches: false }));

    expect(container.querySelector(".ttyd-sidebar-overlay")).toBeNull();
    expect(getByTestId("panel-workspace")).toBeTruthy();
    expect(getByTestId("panel-info")).toBeTruthy();
    expect(queryByTestId("panel-files")).toBeNull(); // files was never active
  });
});

// ── Terminal workspace: center host, strip, welcome overlay (tasks 2.1–2.3) ──

let termMounts = 0;

function TermProbe({ instanceId }: { instanceId: string }) {
  const [marker] = useState(() => ++termMounts);
  return (
    <input aria-label={`term ${instanceId}`} defaultValue={`mount-${marker}`} />
  );
}

function registerTerminalProbe() {
  termMounts = 0;
  registerPaneContent(TERMINAL_SURFACE_ID, (id) => (
    <TermProbe instanceId={id} />
  ));
}

const centerEl = () => getZoneBody("center") as HTMLElement;
const bodyOfZone = (zone: string) =>
  document.querySelector(
    `[data-context-zone="${zone}"] .ttyd-zone__body`,
  ) as HTMLElement;
const paneEl = (id: string) =>
  document.querySelector<HTMLElement>(`[data-pane-id="${id}"]`);
const centerTabKeys = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-zone-tabs="center"] [data-zone-tab]',
    ),
  ].map((el) => el.getAttribute("data-zone-tab"));
const tabEl = (id: string) =>
  document.querySelector<HTMLElement>(
    `[data-zone-tabs="center"] [data-zone-tab="${TERMINAL_SURFACE_ID}::${id}"]`,
  );

describe("DockShell terminal workspace", () => {
  test("a fresh profile shows the welcome overlay with no strip tabs", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
    expect(centerTabKeys()).toEqual([]);
    expect(
      document.querySelector('[aria-label="New terminal"]'),
    ).not.toBeNull();
  });

  test("the first terminal replaces the overlay and homes its pane in the center; closing the last brings it back", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
    });
    expect(document.querySelector("[data-welcome-overlay]")).toBeNull();
    const pane = paneEl("s1");
    expect(pane).not.toBeNull();
    expect(centerEl().contains(pane)).toBe(true);
    expect(pane!.dataset.paneVisible).toBe("true");
    expect(tabEl("s1")?.getAttribute("aria-selected")).toBe("true");

    act(() => {
      closeInstance(TERMINAL_SURFACE_ID, "s1");
    });
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
    expect(paneEl("s1")).toBeNull();
    expect(tabEl("s1")).toBeNull();
  });

  test("activating a tab swaps which pane the center shows without remounting", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
      openSurface(TERMINAL_SURFACE_ID, "s2");
    });
    const pane1 = paneEl("s1");
    const pane2 = paneEl("s2");
    expect(pane1 && pane2 && pane1 !== pane2).toBe(true);
    // s2 opened last and is the center terminal; s1 stays mounted behind.
    expect(pane2!.dataset.paneVisible).toBe("true");
    expect(pane1!.dataset.paneVisible).toBe("false");
    expect(centerEl().contains(pane1)).toBe(true);
    expect(centerEl().contains(pane2)).toBe(true);

    // Dirty s1's DOM state; a remount would reset it.
    const input1 = pane1!.querySelector("input") as HTMLInputElement;
    input1.value = "typed";

    fireEvent.click(tabEl("s1")!);
    expect(paneEl("s1")).toBe(pane1); // same pane node
    expect(paneEl("s2")).toBe(pane2);
    expect(pane1!.dataset.paneVisible).toBe("true");
    expect(pane2!.dataset.paneVisible).toBe("false");
    expect(pane1!.querySelector("input")).toBe(input1);
    expect(input1.value).toBe("typed");
    expect(termMounts).toBe(2); // each session mounted exactly once
  });

  test("a zone-homed terminal leaves the center strip and lands in its zone body", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "c1");
      openSurface(TERMINAL_SURFACE_ID, "z1", { home: "bottom" });
    });
    expect(tabEl("c1")).not.toBeNull();
    expect(tabEl("z1")).toBeNull();
    const paneZ = paneEl("z1");
    expect(bodyOfZone("bottom").contains(paneZ)).toBe(true);
    expect(paneZ!.dataset.paneVisible).toBe("true");
    // The center still shows its own terminal.
    expect(paneEl("c1")!.dataset.paneVisible).toBe("true");
    expect(document.querySelector("[data-welcome-overlay]")).toBeNull();
  });

  test("closing a tab keeps its sibling pane untouched", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
      openSurface(TERMINAL_SURFACE_ID, "s2");
    });
    const pane1 = paneEl("s1");
    // Terminal tabs all label "terminal"; target s2's close button by tab key.
    fireEvent.click(tabEl("s2")!.querySelector(".ttyd-zone-tabs__close")!);
    expect(paneEl("s2")).toBeNull();
    expect(paneEl("s1")).toBe(pane1);
    expect(termMounts).toBe(2); // nothing remounted to promote the sibling
    expect(document.querySelector("[data-welcome-overlay]")).toBeNull();
    expect(tabEl("s1")?.getAttribute("aria-selected")).toBe("true");
  });

  test("the new-terminal action starts a session through the creation seam", async () => {
    registerDefaultPanels();
    registerTerminalProbe();
    const calls: Array<[string, RequestInit | undefined]> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        calls.push([input, init]);
        return { ok: true, status: 200, json: async () => ({}) } as Response;
      }),
    );
    render(<DockShell />);
    await act(async () => {
      fireEvent.click(document.querySelector('[aria-label="New terminal"]')!);
    });
    expect(calls[0]?.[0]).toBe("/api/sessions");
    const body = JSON.parse(calls[0]?.[1]?.body as string);
    expect(String(body.name)).toMatch(/^new-\d+$/);
    expect(paneEl(body.name)?.dataset.paneVisible).toBe("true");
    expect(tabEl(body.name)).not.toBeNull();
    expect(termMounts).toBe(1);
  });

  test("dragging a tab reorders the strip; the order survives a reload", async () => {
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1");
      openSurface(TERMINAL_SURFACE_ID, "s2");
      openSurface(TERMINAL_SURFACE_ID, "s3");
    });
    const tabs = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-zone-tabs="center"] [data-zone-tab]',
      ),
    ];
    // jsdom lays out nothing: give the tabs a horizontal 80px pitch.
    tabs.forEach((el, i) => {
      el.getBoundingClientRect = () => new DOMRect(i * 80, 0, 76, 28);
    });
    const [first, , last] = tabs;
    const pitch = 80;
    fireEvent.mouseDown(first, { button: 0, clientX: 20, clientY: 14 });
    fireEvent.mouseMove(last, { clientX: 20 + pitch * 1.5, clientY: 14 });
    fireEvent.mouseMove(last, { clientX: 2 * pitch + 20, clientY: 14 });
    fireEvent.mouseUp(last, { clientX: 2 * pitch + 20, clientY: 14 });
    await new Promise((resolve) => setTimeout(resolve, 250));

    const expected = [
      `${TERMINAL_SURFACE_ID}::s2`,
      `${TERMINAL_SURFACE_ID}::s3`,
      `${TERMINAL_SURFACE_ID}::s1`,
    ];
    expect(centerTabKeys()).toEqual(expected);
    expect(
      hostTabs(getSurfaceZonesState(), "center").map((tab) => tab.id),
    ).toEqual(["s2", "s3", "s1"]);

    // Reload: the module store re-hydrates from the persisted key with the
    // dragged order.
    cleanup();
    resetSurfaceZonesStoreForTests();
    resetZoneHostsForTests();
    registerDefaultPanels();
    registerTerminalProbe();
    render(<DockShell />);
    expect(centerTabKeys()).toEqual(expected);
  });

  test("a file moved into the center dismisses the welcome overlay; closing the last tab returns it", () => {
    registerDefaultPanels();
    registerTerminalProbe();
    registerPaneContent(EDITOR_SURFACE_ID, (path) => (
      <TermProbe instanceId={path} />
    ));
    render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "docs/a.md", { home: "right" });
    });
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
    act(() => {
      homeInstance(EDITOR_SURFACE_ID, "docs/a.md", "center");
    });
    // The moved file is the center's active tab: its pane shows, the overlay
    // leaves, and the center's strip lists it beside no terminal.
    expect(document.querySelector("[data-welcome-overlay]")).toBeNull();
    expect(centerTabKeys()).toEqual([`${EDITOR_SURFACE_ID}::docs/a.md`]);
    expect(centerEl().contains(paneEl("docs/a.md"))).toBe(true);
    expect(paneEl("docs/a.md")!.dataset.paneVisible).toBe("true");
    act(() => {
      closeInstance(EDITOR_SURFACE_ID, "docs/a.md");
    });
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
  });
});

// ── Content-driven rail entries (task 4.3) ─────────────────────────────────

describe("DockShell content-driven rail entries", () => {
  const railIconLabels = () =>
    [...document.querySelectorAll<HTMLElement>(".ttyd-context-rail__item")].map(
      (el) => el.getAttribute("aria-label"),
    );

  beforeEach(() => {
    registerPaneContent(TERMINAL_SURFACE_ID, (id) => (
      <TermProbe instanceId={id} />
    ));
    registerPaneContent(EDITOR_SURFACE_ID, (path) => (
      <TermProbe instanceId={path} />
    ));
    for (const id of ["editor", "diff", "terminal"]) {
      registerSidebarPanel(makePanel(id, "right"));
    }
  });

  test("hidden while empty: no editor/diff/terminal entries and center terminals stay out", () => {
    registerDefaultPanels();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1"); // center-homed: strip chrome, not rail
    });
    expect(railIconLabels()).toEqual(["info", "files", "git"]);
  });

  test("opening a file reveals the editor entry with the file active in its zone", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    });
    expect(railIconLabels()).toEqual(["info", "files", "git", "editor"]);
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("editor");
    const body = container.querySelector(
      '[data-context-zone="right"] .ttyd-zone__body',
    );
    expect(body?.querySelector("[data-pane-id='a.ts']")).not.toBeNull();
  });

  test("the terminal entry appears only for zoned terminals and leaves with the last", () => {
    registerDefaultPanels();
    render(<DockShell />);
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    });
    expect(railIconLabels()).toContain("terminal");
    act(() => {
      closeInstance(TERMINAL_SURFACE_ID, "s1");
    });
    expect(railIconLabels()).not.toContain("terminal");
  });

  test("a file moved to the center leaves the rail entry and digits; moving it back returns them", () => {
    registerDefaultPanels();
    render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    });
    // Editor is the 4th visible entry while its file lives in a zone.
    expect(railIconLabels()).toEqual(["info", "files", "git", "editor"]);
    // The tab moves to the center: the center's strip represents it now.
    act(() => {
      homeInstance(EDITOR_SURFACE_ID, "a.ts", "center");
    });
    expect(railIconLabels()).toEqual(["info", "files", "git"]);
    // Digit 4 is gone with it: Ctrl+4 must not activate anything new.
    const before = getSurfaceZonesState().zones.right.activeSurface;
    pressKey("4", { ctrlKey: true });
    expect(getSurfaceZonesState().zones.right.activeSurface).toBe(before);
    // Moving the tab back to a zone returns the entry.
    act(() => {
      homeInstance(EDITOR_SURFACE_ID, "a.ts", "right");
    });
    expect(railIconLabels()).toEqual(["info", "files", "git", "editor"]);
  });

  test("the editor entry leaves when the last file closes, and the digits remap", () => {
    registerDefaultPanels();
    render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
      openSurface(EDITOR_SURFACE_ID, "b.ts", { home: "right" });
    });
    // Editor is the 4th visible entry: Ctrl+4 activates its newest file.
    pressKey("4", { ctrlKey: true });
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("editor");
    // Close one file: the entry (and its digit) stays while one remains.
    act(() => {
      closeInstance(EDITOR_SURFACE_ID, "a.ts");
    });
    expect(railIconLabels()).toContain("editor");
    // Closing the last file drops the entry — digit 4 is gone: Ctrl+4 with
    // no 4th panel must not activate anything new.
    act(() => {
      closeInstance(EDITOR_SURFACE_ID, "b.ts");
    });
    expect(railIconLabels()).toEqual(["info", "files", "git"]);
    const before = getSurfaceZonesState().zones.right.activeSurface;
    pressKey("4", { ctrlKey: true });
    expect(getSurfaceZonesState().zones.right.activeSurface).toBe(before);
  });
});

// ── The shell's floor: the status bar slot (change add-dock-status-bar) ──────

describe("DockShell status bar", () => {
  const RUST_SERVER: LspServer = {
    id: "rust-analyzer",
    name: "rust-analyzer",
    languages: { rs: "rust" },
    initializationOptions: null,
    install: null,
    detected: "/usr/local/bin/rust-analyzer",
  };

  beforeEach(() => {
    __installLspCatalogForTests([RUST_SERVER]);
    registerPaneContent(EDITOR_SURFACE_ID, (path) => (
      <TermProbe instanceId={path} />
    ));
  });

  test("the bar renders beneath the workspace row, outside the zone system", () => {
    registerDefaultPanels();
    const { container } = render(<DockShell />);
    // No editor tab: the LSP item has nothing to report, so no strip at all.
    expect(container.querySelector("[data-status-bar]")).toBeNull();

    act(() => {
      openSurface(EDITOR_SURFACE_ID, "repo/src/main.rs", { home: "right" });
    });

    const shell = container.querySelector(".ttyd-shell") as HTMLElement;
    const bar = shell.querySelector("[data-status-bar]") as HTMLElement;
    expect(bar).not.toBeNull();
    const row = shell.querySelector("[data-workspace-row]") as HTMLElement;
    // The strip is the shell's floor: a sibling after the whole row band, not
    // a zone, a column, or anything inside the row.
    expect(bar.parentElement).toBe(shell);
    expect(
      row.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(bar.closest("[data-context-zone]")).toBeNull();
    expect(row.contains(bar)).toBe(false);
    expect(bar.querySelector("[data-status-bar-item='lsp']")).not.toBeNull();

    // Closing the last editor tab takes the strip away again.
    act(() => closeInstance(EDITOR_SURFACE_ID, "repo/src/main.rs"));
    expect(shell.querySelector("[data-status-bar]")).toBeNull();
  });

  test("no app stylesheet styles the bar's DOM", () => {
    // Vitest runs from the app package root; jsdom serves modules over http,
    // so `import.meta.url` is no file path to resolve against.
    const src = join(process.cwd(), "src");
    const sheets = readdirSync(src, {
      recursive: true,
      encoding: "utf8",
    }).filter((file) => file.endsWith(".scss") || file.endsWith(".css"));
    expect(sheets.length).toBeGreaterThan(0);
    for (const sheet of sheets) {
      expect(readFileSync(join(src, sheet), "utf8"), sheet).not.toContain(
        "ttyd-status-bar",
      );
    }
  });
});
