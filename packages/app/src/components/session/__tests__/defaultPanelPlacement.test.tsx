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

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
});

describe("default sidebar placement (sidebar-placement spec)", () => {
  test("the workspace panel is the left rail's panel", () => {
    registerDefaultSidebarPanels();
    expect(getLeftRailPanels().map((p) => p.id)).toEqual(["workspace"]);
  });

  test("info, files, search and git register as right-zone surfaces, info first", () => {
    registerDefaultSidebarPanels();
    const surfaces = getSurfacePanels();
    // The stage-3 multi-instance surfaces trail the user panels (default
    // right); notebook joins them (add-agent-notebook-mvp, 10.1); the
    // extension output surface follows git (createOutputChannel) — the views
    // they contribute register per view, as they come and go.
    expect(surfaces.map((p) => p.id)).toEqual([
      "info",
      "files",
      "search",
      "git",
      "output",
      "editor",
      "diff",
      "terminal",
      "notebook",
    ]);
    for (const surface of surfaces) {
      expect(panelDefaultZone(surface)).toBe(
        surface.id === "output" ? "bottom" : "right",
      );
    }
  });

  test("a fresh profile opens the right zone with the Info surface active", () => {
    registerDefaultSidebarPanels();
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
    expect(activeSurfaceOfZone(state, "bottom")).toBeNull();
  });
});
