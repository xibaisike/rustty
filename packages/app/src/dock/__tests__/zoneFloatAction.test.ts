import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  activateInstance,
  activateSurface,
  getSurfaceZonesState,
  hostOfTab,
  isZoneOpen,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import {
  floatSurface,
  floatTab,
  floatZoneOf,
} from "../controller/ZoneFloatController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { TERMINAL_SURFACE_ID } from "../surface/surfaceInstances";

const panel = (
  id: string,
  defaultZone?: "right" | "bottom",
): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  defaultZone,
});

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  registerSidebarPanel(panel("info"));
  registerSidebarPanel(panel("bottomy", "bottom"));
});

describe("float drop actions", () => {
  test("floatZoneOf resolves a panel's own zone", () => {
    expect(floatZoneOf("info")).toBe("right");
    expect(floatZoneOf("bottomy")).toBe("bottom");
  });

  test("a panel floats in its zone and hands the pair to the shell", () => {
    activateSurface("info");
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);
    const setFloated = vi.fn();

    floatSurface("info", setFloated);

    expect(setFloated).toHaveBeenCalledWith("right", "info");
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);
  });

  test("an instance surface moves its most recently active tab to the float host", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    openSurface(TERMINAL_SURFACE_ID, "s2", { home: "right" });
    const setFloated = vi.fn();

    floatSurface(TERMINAL_SURFACE_ID, setFloated);

    expect(
      hostOfTab(getSurfaceZonesState(), {
        surfaceId: TERMINAL_SURFACE_ID,
        id: "s2",
      }),
    ).toBe("float");
    expect(setFloated).not.toHaveBeenCalled();
  });

  test("a tab dragged to the float target homes there", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "center" });

    floatTab(TERMINAL_SURFACE_ID, "s1");

    const state = getSurfaceZonesState();
    expect(hostOfTab(state, { surfaceId: TERMINAL_SURFACE_ID, id: "s1" })).toBe(
      "float",
    );
    expect(state.activeTab.float).toEqual({
      surfaceId: TERMINAL_SURFACE_ID,
      id: "s1",
    });
  });

  test("floating a zoned tab leaves the zone to its next surface", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "bottom" });
    activateInstance(TERMINAL_SURFACE_ID, "s1");

    floatTab(TERMINAL_SURFACE_ID, "s1");

    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "bottom")).toBe(true);
    expect(state.zones.bottom.activeSurface).toBe("bottomy");
  });
});
