import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { __resetHotkeysForTests } from "../../hotkeys/store";
import { DockShell } from "../components/shell/DockShell";
import { resetPaneContentForTests } from "../components/surface/SurfacePanes";
import { parkSurfaceOnLeftRail } from "../controller/LeftRailController";
import { resetRailPeekForTests } from "../controller/RailPeekController";
import {
  getSurfaceZonesState,
  isZoneOpen,
  resetSurfaceZonesStoreForTests,
  zoneOfSurface,
} from "../controller/SurfaceZonesController";
import { activateSidebarPanel } from "../sidebarActions";
import { loadActivePanels } from "../sidebarPersistence";
import {
  hydrateLeftRailMembers,
  parkOnLeftRail,
} from "../surface/leftRailMembership";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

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

function stubBrowserApis() {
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
}

/** The shell's default left rail: the workspace panel alone. A second tab
 * only appears when a panel is parked on the rail. */
function registerLeftRail() {
  registerSidebarPanel(makePanel("workspace", "left"));
  registerSidebarPanel(makePanel("info", "right"));
}

beforeEach(() => {
  stubBrowserApis();
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetRailPeekForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  __resetHotkeysForTests();
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  vi.unstubAllGlobals();
  Object.defineProperty(window, "innerWidth", {
    writable: true,
    configurable: true,
    value: 1024,
  });
});

describe("the left rail's active panel", () => {
  test("a profile that named the retired projects panel lands on the workspace panel", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ leftOpen: true, leftPanel: "projects" }),
    );
    registerLeftRail();

    const { getByTestId, queryByTestId } = render(<DockShell />);

    expect(getByTestId("panel-workspace")).toBeTruthy();
    expect(queryByTestId("panel-projects")).toBeNull();
  });

  test("falls back to the first registered panel for a stale id", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ leftOpen: true, leftPanel: "gone" }),
    );
    registerLeftRail();

    const { getByTestId } = render(<DockShell />);

    expect(getByTestId("panel-workspace")).toBeTruthy();
  });

  test("falls back to the first registered panel when the id is absent", () => {
    registerLeftRail();

    const { getByTestId } = render(<DockShell />);

    expect(getByTestId("panel-workspace")).toBeTruthy();
  });

  test("a left panel request switches the hosted panel", () => {
    registerLeftRail();
    const { getByTestId, queryByTestId } = render(<DockShell />);

    // The parked panel leaves the zone layout, so the rail is its only host.
    act(() => {
      expect(parkSurfaceOnLeftRail("info")).toBe(true);
    });
    act(() => activateSidebarPanel("left", "workspace"));

    expect(getByTestId("panel-workspace")).toBeTruthy();
    expect(queryByTestId("panel-info")).toBeNull();
  });
});

describe("the left rail's switcher", () => {
  test("lists the rail's panels and swaps the hosted content", () => {
    registerLeftRail();
    const { getByTestId, queryByTestId } = render(<DockShell />);
    act(() => {
      expect(parkSurfaceOnLeftRail("info")).toBe(true);
    });

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["workspace", "info"]);
    // Parking opens the rail on the panel it parked.
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");

    fireEvent.click(tabs[0]);

    expect(getByTestId("panel-workspace")).toBeTruthy();
    expect(queryByTestId("panel-info")).toBeNull();
    expect(screen.getAllByRole("tab")[0].getAttribute("aria-selected")).toBe(
      "true",
    );
  });

  test("the choice persists across a reload", () => {
    registerLeftRail();
    const first = render(<DockShell />);
    act(() => {
      expect(parkSurfaceOnLeftRail("info")).toBe(true);
    });
    first.unmount();

    resetSidebarRegistry();
    registerLeftRail();
    // The boot path hydrates the parked panels before the shell renders.
    hydrateLeftRailMembers(loadActivePanels().leftMembers ?? []);
    const second = render(<DockShell />);

    const tabs = second.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual(["workspace", "info"]);
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    const stored = localStorage.getItem("ttyd-sidebar-active");
    expect(JSON.parse(stored ?? "{}")).toMatchObject({ leftPanel: "info" });
  });
});

describe("parking a panel on the rail", () => {
  test("re-renders the shell with the parked panel on the left rail", () => {
    registerLeftRail();

    render(<DockShell />);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "workspace",
    ]);

    act(() => {
      expect(parkOnLeftRail("info")).toBe(true);
    });

    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "workspace",
      "info",
    ]);
  });
});

describe("the left rail's move-back affordance", () => {
  const openMenu = async (): Promise<HTMLElement> =>
    waitFor(() => {
      const el = document.querySelector('[data-slot="dropdown-menu-content"]');
      if (!el) throw new Error("context menu not open");
      return el as HTMLElement;
    });

  const menuItems = (menu: HTMLElement): HTMLElement[] => [
    ...menu.querySelectorAll<HTMLElement>(
      "div[role^='menuitem'], [role='menuitem'], button",
    ),
  ];

  test("a parked panel's tab offers both zones and returns it to one", async () => {
    registerLeftRail();
    render(<DockShell />);
    act(() => {
      expect(parkOnLeftRail("info")).toBe(true);
    });

    fireEvent.contextMenu(screen.getByRole("tab", { name: "info" }));
    const menu = await openMenu();
    expect(menuItems(menu).map((el) => el.textContent)).toEqual([
      "Move to right zone",
      "Move to bottom zone",
    ]);

    fireEvent.click(menuItems(menu)[1] as HTMLElement);

    // The panel leaves the rail and the bottom zone opens on it.
    await waitFor(() =>
      expect(screen.queryByRole("tab", { name: "info" })).toBeNull(),
    );
    expect(zoneOfSurface(getSurfaceZonesState(), "info")).toBe("bottom");
    expect(isZoneOpen(getSurfaceZonesState(), "bottom")).toBe(true);
    // The rail shows another panel.
    expect(screen.getByTestId("panel-workspace")).toBeTruthy();
  });

  test("a registered left-rail panel offers no move", () => {
    registerLeftRail();
    render(<DockShell />);

    fireEvent.contextMenu(screen.getByRole("tab", { name: "workspace" }));

    expect(
      document.querySelector('[data-slot="dropdown-menu-content"]'),
    ).toBeNull();
  });
});

describe("the narrow-viewport overlay", () => {
  test("hosts the left rail's active panel", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ leftOpen: true, leftPanel: "projects" }),
    );
    registerLeftRail();
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 500,
    });

    const { container, getByTestId } = render(<DockShell />);

    fireEvent.click(container.querySelector(".ttyd-hamburger") as HTMLElement);

    expect(
      container.querySelector(".ttyd-sidebar-overlay--left"),
    ).not.toBeNull();
    // The retired projects id falls back to the workspace panel here too.
    expect(getByTestId("panel-workspace")).toBeTruthy();
  });
});
