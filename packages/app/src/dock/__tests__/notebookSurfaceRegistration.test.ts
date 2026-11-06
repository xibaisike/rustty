/**
 * Notebook surface registration (add-agent-notebook-mvp, task 10.1 /
 * board task-12): "notebook" is a first-class multi-instance surface —
 * default home, mixed host strips, persistence round-trip through the
 * store's sanitize cycle, and strip labels via the shared disambiguation
 * rule (path-based, cross-surface against editor tabs).
 */
import { beforeEach, describe, expect, test } from "vitest";
import { instanceLabel } from "../components/surface/HostTabsRow";
import {
  getSurfaceZonesState,
  openSurface,
  resetSurfaceZonesStoreForTests,
  tabsOfSurface,
} from "../controller/SurfaceZonesController";
import {
  defaultInstanceHome,
  EDITOR_SURFACE_ID,
  INSTANCE_SURFACES,
  isInstanceSurface,
  NOTEBOOK_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";
import {
  loadSurfaceZones,
  saveSurfaceZones,
} from "../zone/surfaceZonesPersistence";

beforeEach(() => {
  localStorage.clear();
  resetSurfaceZonesStoreForTests();
});

describe("notebook instance surface", () => {
  test("registers as an instance surface with the editor's default home", () => {
    expect(INSTANCE_SURFACES).toContain("notebook");
    expect(NOTEBOOK_SURFACE_ID).toBe("notebook");
    expect(isInstanceSurface("notebook")).toBe(true);
    expect(isInstanceSurface("notebooks")).toBe(false);
    // Zone default like editor/diff; terminals keep the center.
    expect(defaultInstanceHome(NOTEBOOK_SURFACE_ID)).toBe("right");
    expect(defaultInstanceHome(NOTEBOOK_SURFACE_ID, "bottom")).toBe("bottom");
    expect(defaultInstanceHome(TERMINAL_SURFACE_ID)).toBe("center");
  });

  test("notebook tabs join mixed host strips alongside terminals and files", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1"); // center-homed
    openSurface(NOTEBOOK_SURFACE_ID, "notes/alpha.md"); // right-homed
    openSurface(EDITOR_SURFACE_ID, "notes/alpha.md"); // same path, other surface

    const state = getSurfaceZonesState();
    const right = state.tabs.right.map((tab) => `${tab.surfaceId}:${tab.id}`);
    expect(right).toEqual(["notebook:notes/alpha.md", "editor:notes/alpha.md"]);
    expect(state.tabs.center.map((tab) => tab.id)).toEqual(["s1"]);
    expect(tabsOfSurface(state, NOTEBOOK_SURFACE_ID)).toHaveLength(1);
    // The notebook tab is the right zone's active one (most recent).
    expect(state.activeTab.right).toMatchObject({
      surfaceId: "editor",
      id: "notes/alpha.md",
    });
  });

  test("persistence round-trip keeps notebook tabs (reload restores placement)", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1");
    openSurface(NOTEBOOK_SURFACE_ID, "notes/alpha.md");
    openSurface(NOTEBOOK_SURFACE_ID, "notes/beta.md", { home: "center" });
    saveSurfaceZones(getSurfaceZonesState());

    // The reload path: localStorage → parse → sanitize (isInstanceSurface
    // now admits "notebook", so its tabs survive hygiene).
    const loaded = loadSurfaceZones({
      knownSurfaces: new Map(),
      defaultSurfaceId: null,
    });
    const rightNotebooks = loaded.tabs.right
      .filter((tab) => tab.surfaceId === "notebook")
      .map((tab) => tab.id);
    expect(rightNotebooks).toEqual(["notes/alpha.md"]);
    const centerIds = loaded.tabs.center.map(
      (tab) => `${tab.surfaceId}:${tab.id}`,
    );
    expect(centerIds).toContain("notebook:notes/beta.md");
    expect(centerIds).toContain("terminal:s1");
  });
});

describe("strip labels — shared disambiguation rule", () => {
  test("notebooks label by document path basename", () => {
    expect(instanceLabel(NOTEBOOK_SURFACE_ID, "notes/alpha.md", [])).toBe(
      "alpha.md",
    );
    expect(instanceLabel(NOTEBOOK_SURFACE_ID, "alpha.md", [])).toBe("alpha.md");
  });

  test("same-basename siblings disambiguate across surfaces (notebook vs editor)", () => {
    const siblings = [{ surfaceId: EDITOR_SURFACE_ID, id: "other/alpha.md" }];
    expect(instanceLabel(NOTEBOOK_SURFACE_ID, "notes/alpha.md", siblings)).toBe(
      "notes/alpha.md",
    );
    // And from the editor's perspective the rule is symmetric.
    expect(
      instanceLabel(EDITOR_SURFACE_ID, "other/alpha.md", [
        { surfaceId: NOTEBOOK_SURFACE_ID, id: "notes/alpha.md" },
      ]),
    ).toBe("other/alpha.md");
  });

  test("terminals keep labeling by session id next to notebooks", () => {
    expect(
      instanceLabel(TERMINAL_SURFACE_ID, "zsh-1", [
        { surfaceId: NOTEBOOK_SURFACE_ID, id: "notes/zsh-1" },
      ]),
    ).toBe("zsh-1");
  });
});
