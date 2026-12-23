import { act, cleanup, render, screen } from "@testing-library/react";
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
} from "../controller/SurfaceZonesController";
import { loadActivePanels } from "../sidebarPersistence";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * The park flow at the shell level (task 4.1): a panel moved to the left rail
 * leaves the context rail and the zone layout, and the sidebar opens on it —
 * the rail equivalent of "the target zone opens on the surface".
 */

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

function registerWorld() {
  registerSidebarPanel(makePanel("sessions", "left"));
  registerSidebarPanel(makePanel("info", "right"));
  registerSidebarPanel(makePanel("files", "right"));
}

const dockedCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-context-panel-open="true"]`,
  );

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
});

describe("parking a panel from the zone layout", () => {
  test("the panel joins the left rail, the sidebar opens on it, and its zone closes", () => {
    // A collapsed sidebar: parking has to open it.
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ leftOpen: false }),
    );
    registerWorld();

    render(<DockShell />);
    // The collapsed sidebar hosts the registered panel only; the right zone
    // shows info.
    expect(loadActivePanels().leftOpen).toBe(false);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "sessions",
    ]);
    expect(dockedCardOf("right")).not.toBeNull();

    act(() => {
      expect(parkSurfaceOnLeftRail("info")).toBe(true);
    });

    // The rail lists it after the registered panel and hosts it.
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "sessions",
      "info",
    ]);
    expect(screen.getByTestId("panel-info")).toBeTruthy();
    // The sidebar opened on it — the rail's "the target opens on the surface".
    expect(loadActivePanels()).toMatchObject({
      leftOpen: true,
      leftPanel: "info",
    });
    // Its icon left the context rail…
    expect(screen.queryByRole("button", { name: "info" })).toBeNull();
    expect(screen.getByRole("button", { name: "files" })).toBeTruthy();
    // …and no zone claims it any more.
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);
    expect(dockedCardOf("right")).toBeNull();
  });

  test("a panel that is not the zone's active surface leaves without closing it", () => {
    registerWorld();

    render(<DockShell />);
    expect(dockedCardOf("right")).not.toBeNull();

    act(() => {
      expect(parkSurfaceOnLeftRail("files")).toBe(true);
    });

    // The zone keeps showing info; files is simply off the rails.
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);
    expect(dockedCardOf("right")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "files" })).toBeNull();
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "sessions",
      "files",
    ]);
  });
});
