import { beforeEach, describe, expect, test } from "vitest";
import {
  CLOSED_ZONE_VIEW,
  type HostTab,
  type SurfaceZonesState,
  type TabRef,
} from "../controller/SurfaceZonesController";
import { loadActivePanels } from "../sidebarPersistence";
import {
  getLeftRailMembers,
  hydrateLeftRailMembers,
  resetLeftRailMembers,
} from "../surface/leftRailMembership";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  loadSurfaceZones,
  type SurfaceZoneMetas,
  sanitizeSurfaceZonesState,
  saveSurfaceZones,
} from "../zone/surfaceZonesPersistence";
import type { PaneHost } from "../zone/zoneHosts";

const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  position,
});

function registerPanels() {
  registerSidebarPanel(makePanel("sessions", "left"));
  registerSidebarPanel(makePanel("info", "right"));
  registerSidebarPanel(makePanel("files", "right"));
  registerSidebarPanel(makePanel("search", "right"));
  registerSidebarPanel(makePanel("git", "right"));
}

const metas = (): SurfaceZoneMetas => {
  const known = new Map<string, "right" | "bottom">();
  for (const id of ["info", "files", "search", "git"]) known.set(id, "right");
  return known;
};

const tab = (surfaceId: string, id: string, lastActive = 0): HostTab => ({
  surfaceId: surfaceId as HostTab["surfaceId"],
  id,
  lastActive,
});
const ref = (surfaceId: string, id: string): TabRef => ({
  surfaceId: surfaceId as TabRef["surfaceId"],
  id,
});

const emptyTabs = (): Record<PaneHost, HostTab[]> => ({
  right: [],
  bottom: [],
  center: [],
  float: [],
});
const emptyActiveTab = (): Record<PaneHost, TabRef | null> => ({
  right: null,
  bottom: null,
  center: null,
  float: null,
});

const state = (overrides?: Partial<SurfaceZonesState>): SurfaceZonesState => ({
  placement: {},
  zones: {
    right: { ...CLOSED_ZONE_VIEW },
    bottom: { ...CLOSED_ZONE_VIEW },
  },
  sizes: {},
  hostSizes: {},
  tabs: emptyTabs(),
  activeTab: emptyActiveTab(),
  ...overrides,
});

const tabIds = (loaded: SurfaceZonesState, host: PaneHost) =>
  loaded.tabs[host].map((entry) => `${entry.surfaceId}::${entry.id}`);

beforeEach(() => {
  resetSidebarRegistry();
  localStorage.clear();
});

describe("surface zone persistence: seeding", () => {
  test("seeds the right zone from the legacy right-side panel id", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ left: "sessions", right: "git" }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded.zones.right).toEqual({
      isOpen: true,
      expanded: false,
      activeSurface: "git",
    });
    // The seed is one-way: the legacy key is left untouched for old builds…
    expect(JSON.parse(localStorage.getItem("ttyd-sidebar-active")!).right).toBe(
      "git",
    );
    // …and it writes through at once, in the versioned shape.
    expect(JSON.parse(localStorage.getItem("ttyd-surface-zones")!)).toEqual({
      version: 3,
      placement: {},
      zones: loaded.zones,
      sizes: {},
      hostSizes: {},
      tabs: loaded.tabs,
      activeTab: loaded.activeTab,
    });
  });

  test("does not seed when the new key exists", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ left: "sessions", right: "git" }),
    );
    saveSurfaceZones(
      state({
        zones: {
          right: { ...CLOSED_ZONE_VIEW, isOpen: true, activeSurface: "files" },
          bottom: { ...CLOSED_ZONE_VIEW },
        },
      }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded.zones.right.activeSurface).toBe("files");
  });

  test("a persisted collapsed right side seeds a closed right zone", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ left: "sessions", right: null }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded.zones.right).toEqual(CLOSED_ZONE_VIEW);
  });

  test("a fresh profile with no legacy right id opens the default surface", () => {
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded.zones.right).toEqual({
      isOpen: true,
      expanded: false,
      activeSurface: "info",
    });
  });

  test("a stale legacy id falls through the hygiene rule to the next surface", () => {
    localStorage.setItem(
      "ttyd-sidebar-active",
      JSON.stringify({ left: "sessions", right: "gone-panel" }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded.zones.right.activeSurface).toBe("info");
  });

  test("with no surfaces registered nothing opens", () => {
    const loaded = loadSurfaceZones({
      knownSurfaces: new Map(),
      defaultSurfaceId: null,
    });
    expect(loaded.zones.right).toEqual(CLOSED_ZONE_VIEW);
  });
});

describe("surface zone persistence: hygiene", () => {
  test("stale placement ids are dropped, live ones survive", () => {
    const dirty = state({
      placement: { ghost: "bottom", files: "bottom" },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.placement).toEqual({ files: "bottom" });
  });

  test("placement equal to the default zone is not stored", () => {
    const dirty = state({ placement: { info: "right", files: "bottom" } });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.placement).toEqual({ files: "bottom" });
  });

  test("an open zone whose active surface is stale falls forward to its next surface", () => {
    const dirty = state({
      placement: { files: "bottom" },
      zones: {
        right: { isOpen: true, expanded: false, activeSurface: "gone-panel" },
        bottom: { isOpen: true, expanded: false, activeSurface: "files" },
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.zones.bottom.activeSurface).toBe("files");
    expect(clean.zones.right.activeSurface).toBe("info");
    expect(clean.zones.right.isOpen).toBe(true);
  });

  test("an open zone with no surface left closes", () => {
    const dirty = state({
      zones: {
        right: { ...CLOSED_ZONE_VIEW },
        bottom: { isOpen: true, expanded: true, activeSurface: "gone-panel" },
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.zones.bottom).toEqual(CLOSED_ZONE_VIEW);
  });

  test("a closed zone drops a stale memory but keeps a moved one for restore", () => {
    const dirty = state({
      placement: { info: "bottom" },
      zones: {
        right: { isOpen: false, expanded: false, activeSurface: "stale" },
        bottom: { isOpen: false, expanded: false, activeSurface: "info" },
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.zones.right.activeSurface).toBeNull();
    expect(clean.zones.bottom.activeSurface).toBe("info");
  });

  test("stale sizes are dropped and invalid numbers ignored", () => {
    const dirty = state({
      sizes: { ghost: { width: 400 }, info: { width: 420 } },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.sizes).toEqual({ info: { width: 420 } });
  });

  test("an expanded closed zone loses its expanded flag", () => {
    const dirty = state({
      zones: {
        right: { isOpen: false, expanded: true, activeSurface: "info" },
        bottom: { ...CLOSED_ZONE_VIEW },
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.zones.right.expanded).toBe(false);
  });

  test("tab lists drop unknown surfaces, duplicate composites, and bad stamps", () => {
    const dirty = state({
      tabs: {
        ...emptyTabs(),
        right: [
          tab("editor", "a.ts", 5),
          tab("editor", "a.ts", 9), // duplicate composite: first wins
          tab("bogus", "x", 1), // unknown surface
          tab("terminal", "", 1), // empty id
          tab("diff", "b", Number.NaN), // bad stamp falls to 0
        ],
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.tabs.right).toEqual([
      { surfaceId: "editor", id: "a.ts", lastActive: 5 },
      { surfaceId: "diff", id: "b", lastActive: 0 },
    ]);
  });

  test("an instance appears in one host only: the first host holding it wins", () => {
    const dirty = state({
      tabs: {
        ...emptyTabs(),
        right: [tab("editor", "a.ts", 1)],
        bottom: [tab("editor", "a.ts", 9)],
        center: [tab("editor", "a.ts", 3)],
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    expect(clean.tabs.right).toHaveLength(1);
    expect(clean.tabs.bottom).toEqual([]);
    expect(clean.tabs.center).toEqual([]);
  });

  test("a dangling active-tab pointer is nulled; a missing one is repaired", () => {
    const dirty = state({
      zones: {
        ...state().zones,
        right: { isOpen: true, expanded: false, activeSurface: "editor" },
        bottom: { isOpen: true, expanded: false, activeSurface: "editor" },
      },
      tabs: {
        ...emptyTabs(),
        right: [tab("editor", "a.ts", 1), tab("diff", "d1", 4)],
        bottom: [tab("editor", "b.ts", 2)],
      },
      activeTab: {
        ...emptyActiveTab(),
        right: ref("editor", "gone"), // dangling: repaired from the list
        bottom: ref("editor", "nope"), // dangling: repaired from the list
      },
    });
    const clean = sanitizeSurfaceZonesState(dirty, metas());
    // Repaired to the host's most recent tab, and the surface follows it.
    expect(clean.activeTab.right).toEqual(ref("diff", "d1"));
    expect(clean.zones.right.activeSurface).toBe("diff");
    expect(clean.activeTab.bottom).toEqual(ref("editor", "b.ts"));
    expect(clean.zones.bottom.activeSurface).toBe("editor");
  });

  test("a zone showing tabs with none homed falls forward to a panel or closes", () => {
    const clean = sanitizeSurfaceZonesState(
      state({
        zones: {
          right: { isOpen: true, expanded: false, activeSurface: "terminal" },
          bottom: { isOpen: true, expanded: false, activeSurface: "editor" },
        },
        tabs: emptyTabs(),
      }),
      metas(),
    );
    // The right zone falls forward to its next registered panel.
    expect(clean.zones.right).toEqual({
      isOpen: true,
      expanded: false,
      activeSurface: "info",
    });
    // The bottom zone has no panel placed there: it closes.
    expect(clean.zones.bottom).toEqual(CLOSED_ZONE_VIEW);
  });

  test("a closed zone keeps its remembered panel while tabs wait behind a panel", () => {
    const clean = sanitizeSurfaceZonesState(
      state({
        zones: {
          ...state().zones,
          right: { isOpen: true, expanded: false, activeSurface: "git" },
        },
        tabs: { ...emptyTabs(), right: [tab("editor", "a.ts", 1)] },
        activeTab: { ...emptyActiveTab(), right: ref("editor", "a.ts") },
      }),
      metas(),
    );
    // The panel shows; the pointer is retained for the tab's return.
    expect(clean.zones.right.activeSurface).toBe("git");
    expect(clean.activeTab.right).toEqual(ref("editor", "a.ts"));
  });
});

describe("surface zone persistence: round trip", () => {
  test("save then load restores the arrangement unchanged", () => {
    registerPanels();
    const arrangement = state({
      placement: { files: "bottom", git: "bottom" },
      zones: {
        right: { isOpen: true, expanded: true, activeSurface: "info" },
        bottom: { isOpen: true, expanded: false, activeSurface: "git" },
      },
      sizes: {
        files: { width: 500 },
        info: { width: 420 },
        git: { height: 240 },
      },
      hostSizes: { right: { width: 460 }, bottom: { height: 300 } },
      tabs: {
        ...emptyTabs(),
        right: [tab("editor", "a.ts", 3), tab("terminal", "s1", 7)],
        bottom: [tab("diff", "d1", 2)],
        center: [tab("terminal", "s2", 9), tab("editor", "b.ts", 4)],
        float: [tab("terminal", "s3", 11)],
      },
      activeTab: {
        right: ref("terminal", "s1"),
        bottom: ref("diff", "d1"),
        center: ref("editor", "b.ts"),
        float: ref("terminal", "s3"),
      },
    });
    saveSurfaceZones(arrangement);
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded).toEqual(arrangement);
  });

  test("a malformed payload loads the fresh default arrangement", () => {
    localStorage.setItem("ttyd-surface-zones", "{not json");
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(loaded.zones.right).toEqual({
      isOpen: true,
      expanded: false,
      activeSurface: "info",
    });
    expect(loaded.placement).toEqual({});
    expect(loaded.sizes).toEqual({});
    expect(loaded.tabs.right).toEqual([]);
    expect(loaded.activeTab.center).toBeNull();
  });

  test("a stale id in the stored key is dropped from the key at load", () => {
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        version: 3,
        placement: { ghost: "bottom", files: "bottom" },
        zones: {
          right: { isOpen: false, expanded: false, activeSurface: null },
          bottom: { isOpen: true, expanded: false, activeSurface: "ghost" },
        },
        sizes: { ghost: { width: 500 } },
        hostSizes: {},
        tabs: emptyTabs(),
        activeTab: emptyActiveTab(),
      }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    // In memory: the bottom zone fell forward to its next surface.
    expect(loaded.zones.bottom.activeSurface).toBe("files");
    // And the stored key no longer carries the stale id.
    const stored = JSON.parse(localStorage.getItem("ttyd-surface-zones")!);
    expect(stored.placement.ghost).toBeUndefined();
    expect(stored.sizes.ghost).toBeUndefined();
    expect(stored.zones.bottom.activeSurface).toBe("files");
  });
});

describe("surface zone persistence: legacy derivation", () => {
  test("a version-less payload derives into per-host tab lists, order and active preserved", () => {
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        placement: {},
        zones: {
          right: { isOpen: true, expanded: false, activeSurface: "editor" },
          bottom: { isOpen: true, expanded: false, activeSurface: "terminal" },
        },
        sizes: {
          editor: { width: 520 },
          terminal: { height: 260 },
        },
        instances: {
          editor: [
            { id: "a.ts", home: "right", lastActive: 4 },
            { id: "b.ts", home: "right", lastActive: 8 },
            { id: "c.ts", home: "center", lastActive: 1 },
          ],
          diff: [{ id: "d1", home: "bottom", lastActive: 2 }],
          terminal: [
            { id: "s1", home: "center", lastActive: 3 },
            { id: "s2", home: "center", lastActive: 6 },
            { id: "s3", home: "bottom", lastActive: 9 },
          ],
        },
      }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });

    // Every instance survives as a tab in its former home: editor, then
    // diff, then terminal within a host, per-surface order preserved.
    expect(tabIds(loaded, "right")).toEqual(["editor::a.ts", "editor::b.ts"]);
    expect(tabIds(loaded, "bottom")).toEqual(["diff::d1", "terminal::s3"]);
    expect(tabIds(loaded, "center")).toEqual([
      "editor::c.ts",
      "terminal::s1",
      "terminal::s2",
    ]);

    // Active pointers: the remembered surface's most recent tab, else the
    // host's most recent.
    expect(loaded.activeTab.right).toEqual(ref("editor", "b.ts"));
    expect(loaded.activeTab.bottom).toEqual(ref("terminal", "s3"));
    expect(loaded.activeTab.center).toEqual(ref("terminal", "s2"));

    // Host sizes seed from the remembered surface's per-surface size.
    expect(loaded.hostSizes.right).toEqual({ width: 520 });
    expect(loaded.hostSizes.bottom).toEqual({ height: 260 });

    // The derivation persists through in the versioned shape.
    expect(
      JSON.parse(localStorage.getItem("ttyd-surface-zones")!).version,
    ).toBe(3);
  });

  test("legacy junk instances are repaired before deriving", () => {
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        placement: {},
        zones: {
          right: { ...CLOSED_ZONE_VIEW },
          bottom: { ...CLOSED_ZONE_VIEW },
        },
        sizes: {},
        instances: {
          terminal: [
            { id: "a", home: "center", lastActive: 5 },
            { id: "a", home: "bottom", lastActive: 9 }, // duplicate: first wins
            { id: "b", home: "nowhere", lastActive: "x" }, // home repaired to center
            { id: "", home: "center", lastActive: 1 }, // dropped
            "junk",
          ],
          bogus: [{ id: "x", home: "center", lastActive: 1 }], // unknown surface
        },
      }),
    );
    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });
    expect(tabIds(loaded, "center")).toEqual(["terminal::a", "terminal::b"]);
    expect(loaded.activeTab.center).toEqual(ref("terminal", "a"));
  });
});

describe("surface zone persistence: left-zone migration", () => {
  /** A profile whose registration still declared a left default zone. */
  const metasWithLeftDefault = (): SurfaceZoneMetas => {
    const known = new Map<string, "right" | "bottom" | "left">(metas());
    known.set("search", "left");
    return known;
  };

  test("a version 2 payload's left zone becomes membership and right-zone tabs", () => {
    registerPanels();
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        version: 2,
        placement: { info: "left", terminal: "left", files: "bottom" },
        zones: {
          left: { isOpen: true, expanded: false, activeSurface: "terminal" },
          right: { isOpen: true, expanded: false, activeSurface: "git" },
          bottom: { isOpen: false, expanded: false, activeSurface: null },
        },
        sizes: { info: { width: 320 } },
        hostSizes: { left: { width: 400 }, right: { width: 520 } },
        tabs: {
          left: [tab("editor", "a.ts", 5), tab("terminal", "s1", 9)],
          right: [tab("terminal", "s2", 3)],
          bottom: [],
          center: [],
          float: [],
        },
        activeTab: {
          left: ref("terminal", "s1"),
          right: ref("terminal", "s2"),
          bottom: null,
          center: null,
          float: null,
        },
      }),
    );

    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });

    // The left-placed panel joins the rail, in the store and in the key.
    expect(getLeftRailMembers()).toEqual(["info"]);
    expect(loadActivePanels().leftMembers).toEqual(["info"]);
    // An instance surface's left placement becomes right; the panel's is gone.
    expect(loaded.placement).toEqual({ terminal: "right", files: "bottom" });

    // The left zone's tabs re-home at the end of the right zone's list, with
    // their order and stamps intact.
    expect(tabIds(loaded, "right")).toEqual([
      "terminal::s2",
      "editor::a.ts",
      "terminal::s1",
    ]);
    expect(loaded.tabs.right.map((entry) => entry.lastActive)).toEqual([
      3, 5, 9,
    ]);

    // The right zone opens on the instance surface the left zone showed.
    expect(loaded.zones.right).toEqual({
      isOpen: true,
      expanded: false,
      activeSurface: "terminal",
    });
    expect(loaded.activeTab.right).toEqual(ref("terminal", "s1"));

    // The left host size is dropped; the right one survives.
    expect(Object.keys(loaded.hostSizes)).toEqual(["right"]);
    expect(loaded.hostSizes.right).toEqual({ width: 520 });

    // The rewritten payload is version 3 and holds no left trace.
    const stored = JSON.parse(localStorage.getItem("ttyd-surface-zones")!);
    expect(stored.version).toBe(3);
    expect(stored.tabs.left).toBeUndefined();
    expect(stored.zones.left).toBeUndefined();
    expect(stored.hostSizes.left).toBeUndefined();
  });

  test("a panel whose registered default was the left zone joins the rail", () => {
    registerPanels();
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        version: 2,
        placement: {},
        zones: {},
        sizes: { search: { width: 300 } },
        tabs: {},
        activeTab: {},
      }),
    );

    const loaded = loadSurfaceZones({
      knownSurfaces: metasWithLeftDefault(),
      defaultSurfaceId: "info",
    });

    expect(getLeftRailMembers()).toEqual(["search"]);
    expect(loaded.placement).toEqual({});
    // It is no longer a surface, so no zone shows it — and its size rides
    // along for the zone it returns to.
    expect(loaded.zones.right).toEqual(CLOSED_ZONE_VIEW);
    expect(loaded.sizes.search).toEqual({ width: 300 });
  });

  test("a version-less payload's left homes migrate the same way", () => {
    registerPanels();
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        placement: { files: "left" },
        zones: {
          left: { isOpen: true, expanded: false, activeSurface: "terminal" },
          right: { isOpen: false, expanded: false, activeSurface: null },
          bottom: { isOpen: false, expanded: false, activeSurface: null },
        },
        sizes: {},
        instances: {
          terminal: [
            { id: "s1", home: "left", lastActive: 7 },
            { id: "s2", home: "right", lastActive: 2 },
          ],
        },
      }),
    );

    const loaded = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });

    expect(getLeftRailMembers()).toEqual(["files"]);
    expect(tabIds(loaded, "right")).toEqual(["terminal::s2", "terminal::s1"]);
    expect(loaded.zones.right).toEqual({
      isOpen: true,
      expanded: false,
      activeSurface: "terminal",
    });
    expect(loaded.activeTab.right).toEqual(ref("terminal", "s1"));
    expect(
      JSON.parse(localStorage.getItem("ttyd-surface-zones")!).version,
    ).toBe(3);
  });

  test("a second load keeps the migrated profile and does not migrate again", () => {
    registerPanels();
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
        sizes: {},
        tabs: {
          left: [tab("terminal", "s1", 9)],
          right: [],
          bottom: [],
          center: [],
          float: [],
        },
        activeTab: { left: ref("terminal", "s1") },
      }),
    );

    const first = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });

    // A fresh boot hydrates membership from the sidebar key…
    resetLeftRailMembers();
    hydrateLeftRailMembers(loadActivePanels().leftMembers ?? []);
    // …and loads the payload the migration already rewrote.
    const second = loadSurfaceZones({
      knownSurfaces: metas(),
      defaultSurfaceId: "info",
    });

    expect(second).toEqual(first);
    expect(getLeftRailMembers()).toEqual(["info"]);
    // The left zone's tab was re-homed once, not twice.
    expect(tabIds(second, "right")).toEqual(["terminal::s1"]);
    expect(
      JSON.parse(localStorage.getItem("ttyd-surface-zones")!).version,
    ).toBe(3);
  });
});
