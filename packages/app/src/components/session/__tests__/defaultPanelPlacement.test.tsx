import { beforeEach, describe, expect, test } from "vitest";
import {
  activeSurfaceOfZone,
  getSurfaceZonesState,
  resetSurfaceZonesStoreForTests,
} from "../../../dock/controller/SurfaceZonesController";
import {
  getLeftRailPanels,
  getSurfacePanels,
  panelDefaultZone,
  resetSidebarRegistry,
} from "../../../dock/surface/SidebarRegistry";
import { registerDefaultSidebarPanels } from "..";

type Config = Parameters<typeof registerDefaultSidebarPanels>[0];

// Registration only closes over the config; none of it is exercised here.
const config = {
  wsBase: "ws://localhost",
  tokenUrl: "/token",
  clientOptions: {},
  termOptions: {},
  flowControl: {},
} as unknown as Config;

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
});

describe("default sidebar placement (sidebar-placement spec)", () => {
  test("sessions stays on the left rail", () => {
    registerDefaultSidebarPanels(config);
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["sessions"]);
  });

  test("info, files, search and git register as right-zone surfaces, info first", () => {
    registerDefaultSidebarPanels(config);
    const surfaces = getSurfacePanels();
    // The stage-3 multi-instance surfaces trail the user panels (default
    // right); notebook joins them (add-agent-notebook-mvp, 10.1); the
    // extension surfaces follow git (createOutputChannel / createTreeView).
    expect(surfaces.map((p) => p.id)).toEqual([
      "info",
      "files",
      "search",
      "git",
      "output",
      "ext-views",
      "editor",
      "diff",
      "terminal",
      "notebook",
    ]);
    for (const surface of surfaces) {
      expect(panelDefaultZone(surface)).toBe("right");
    }
  });

  test("a fresh profile opens the right zone with the Info surface active", () => {
    registerDefaultSidebarPanels(config);
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
    expect(activeSurfaceOfZone(state, "left")).toBeNull();
    expect(activeSurfaceOfZone(state, "bottom")).toBeNull();
  });
});
