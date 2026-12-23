import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { __resetHotkeysForTests } from "../../hotkeys/store";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import { resetRailPeekForTests } from "../controller/RailPeekController";
import { resetSurfaceZonesStoreForTests } from "../controller/SurfaceZonesController";
import { loadActivePanels } from "../sidebarPersistence";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { TERMINAL_SURFACE_ID } from "../surface/surfaceInstances";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * A profile saved before the rail hosted panels (task 5.2): the shell boots
 * from a version 2 payload whose panels sat in the left zone, and opens with
 * those panels on the left rail and the left zone's tabs in the right zone.
 */

const Panel =
  ({ id }: { id: string }) =>
  () => <div data-testid={`panel-${id}`}>{id} panel</div>;

const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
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

function registerWorld() {
  registerSidebarPanel(makePanel("sessions", "left"));
  registerSidebarPanel(makePanel("info", "right"));
  registerSidebarPanel(makePanel("files", "right"));
  registerPaneContent(TERMINAL_SURFACE_ID, (id) => (
    <div data-testid={`pane-${id}`}>terminal {id}</div>
  ));
}

/** A pre-rail profile: info sat in the left zone, which showed a terminal. */
function writeVersion2Profile() {
  localStorage.setItem(
    "ttyd-surface-zones",
    JSON.stringify({
      version: 2,
      placement: { info: "left" },
      zones: {
        left: { isOpen: true, expanded: false, activeSurface: "terminal" },
        right: { isOpen: false, expanded: false, activeSurface: null },
        bottom: { isOpen: false, expanded: false, activeSurface: null },
      },
      sizes: { info: { width: 320 } },
      hostSizes: { left: { width: 400 } },
      tabs: {
        left: [{ surfaceId: "terminal", id: "s1", lastActive: 9 }],
        right: [],
        bottom: [],
        center: [],
        float: [],
      },
      activeTab: {
        left: { surfaceId: "terminal", id: "s1" },
        right: null,
        bottom: null,
        center: null,
        float: null,
      },
    }),
  );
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
  registerWorld();
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSidebarRegistry();
  vi.unstubAllGlobals();
});

describe("booting a profile saved before the left rail", () => {
  test("its left-zone panel opens on the rail and its tabs in the right zone", () => {
    writeVersion2Profile();

    render(<DockShell />);

    // The panel the left zone held is a rail panel now, after the registered
    // one, and it left the context rail.
    const railTabs = within(
      screen.getByRole("tablist", { name: "Sidebar panels" }),
    ).getAllByRole("tab");
    expect(railTabs.map((tab) => tab.textContent)).toEqual([
      "sessions",
      "info",
    ]);
    expect(screen.queryByRole("button", { name: "info" })).toBeNull();
    expect(loadActivePanels().leftMembers).toEqual(["info"]);

    // The left zone's tab opened in the right zone, which shows it.
    const tab = document.querySelector<HTMLElement>(
      `[data-context-zone="right"] [data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`,
    );
    expect(tab).not.toBeNull();
    expect(screen.getByTestId("pane-s1")).toBeTruthy();

    // The stored payload is the version 3 shape, without the left zone.
    const stored = JSON.parse(localStorage.getItem("ttyd-surface-zones")!);
    expect(stored.version).toBe(3);
    expect(stored.tabs.left).toBeUndefined();
  });
});
