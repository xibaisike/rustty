import { beforeEach, describe, expect, test } from "vitest";
import {
  parkSurfaceOnLeftRail,
  returnSurfaceToZone,
} from "../controller/LeftRailController";
import {
  activateInstance,
  activateSurface,
  activeSurfaceOfZone,
  CLOSED_ZONE_VIEW,
  centerActiveInstance,
  closeInstance,
  closeZone,
  getSurfaceZonesState,
  hasZonedTab,
  homeInstance,
  hostOfTab,
  hostTabs,
  isRegisteredSurface,
  isZoneOpen,
  litSurfaces,
  moveSurfaceToZone,
  openSurface,
  reorderTabs,
  resetSurfaceZonesStoreForTests,
  setHostSize,
  setSurfaceSize,
  sizeOfHost,
  sizeOfSurface,
  surfacesInZone,
  tabKey,
  toggleSurface,
  toggleZone,
  toggleZoneExpanded,
  visibleTab,
  zoneActiveInstance,
  zoneOfSurface,
} from "../controller/SurfaceZonesController";
import { isLeftRailMember } from "../surface/leftRailMembership";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  DIFF_SURFACE_ID,
  EDITOR_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";

/** A minimal surface/panel registration; content is never mounted here. */
const makePanel = (
  id: string,
  position?: SidebarPanelDef["position"],
  defaultZone?: SidebarPanelDef["defaultZone"],
): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  position,
  defaultZone,
});

function registerPanels() {
  registerSidebarPanel(makePanel("sessions", "left"));
  registerSidebarPanel(makePanel("info", "right"));
  registerSidebarPanel(makePanel("files", "right"));
  registerSidebarPanel(makePanel("search", "right"));
  registerSidebarPanel(makePanel("git", "right"));
}

const tabIdsOf = (host: Parameters<typeof hostTabs>[1]) =>
  hostTabs(getSurfaceZonesState(), host).map((tab) => tabKey(tab));

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
});

describe("surfaceZonesStore initial state", () => {
  test("a fresh profile opens only the right zone, on the default surface", () => {
    registerPanels();
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(true);
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
    expect(isZoneOpen(state, "bottom")).toBe(false);
  });

  test("a surface with a default zone opens there", () => {
    registerSidebarPanel(makePanel("info", "right"));
    registerSidebarPanel(makePanel("notes", "right", "bottom"));
    activateSurface("notes");
    const state = getSurfaceZonesState();
    expect(zoneOfSurface(state, "notes")).toBe("bottom");
    expect(isZoneOpen(state, "bottom")).toBe(true);
    expect(activeSurfaceOfZone(state, "bottom")).toBe("notes");
  });
});

describe("surfaceZonesStore actions", () => {
  test("activateSurface opens the surface's zone with it active", () => {
    registerPanels();
    activateSurface("files");
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(true);
    expect(activeSurfaceOfZone(state, "right")).toBe("files");
  });

  test("activating a surface while its zone is closed opens the zone", () => {
    registerPanels();
    closeZone("right");
    activateSurface("search");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("search");
  });

  test("one zone shows exactly one active surface: activation replaces", () => {
    registerPanels();
    activateSurface("info");
    activateSurface("files");
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("files");
    expect(litSurfaces(state)).toEqual(new Set(["files"]));
  });

  test("two zones can be open at once, one surface each", () => {
    registerPanels();
    activateSurface("info");
    moveSurfaceToZone("files", "bottom");
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
    expect(activeSurfaceOfZone(state, "bottom")).toBe("files");
    expect(litSurfaces(state)).toEqual(new Set(["info", "files"]));
  });

  test("closeZone closes and toggleZone restores the remembered surface", () => {
    registerPanels();
    activateSurface("files");
    closeZone("right");
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);
    toggleZone("right");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("files");
  });

  test("toggleZone on an open zone closes it", () => {
    registerPanels();
    toggleZone("right");
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);
  });

  test("toggleZone on a zone with no surfaces placed stays closed", () => {
    registerPanels();
    toggleZone("bottom");
    expect(isZoneOpen(getSurfaceZonesState(), "bottom")).toBe(false);
  });

  test("toggleZone falls forward when the remembered surface moved away", () => {
    registerPanels();
    activateSurface("info");
    moveSurfaceToZone("info", "bottom");
    // The right zone closed when its active surface moved; reopening falls
    // forward to the next surface placed there.
    toggleZone("right");
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(true);
    expect(activeSurfaceOfZone(state, "right")).toBe("files");
    expect(activeSurfaceOfZone(state, "bottom")).toBe("info");
  });

  test("toggleSurface closes the zone when the surface is shown there", () => {
    registerPanels();
    activateSurface("info");
    toggleSurface("info");
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);
  });

  test("toggleSurface activates an unshown surface in its zone", () => {
    registerPanels();
    activateSurface("info");
    toggleSurface("git");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("git");
  });

  test("moving the active surface of an open zone closes the source zone", () => {
    registerPanels();
    activateSurface("info");
    moveSurfaceToZone("info", "bottom");
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(false);
    expect(isZoneOpen(state, "bottom")).toBe(true);
    expect(activeSurfaceOfZone(state, "bottom")).toBe("info");
  });

  test("moving a surface the source zone is not showing leaves the source open", () => {
    registerPanels();
    activateSurface("info");
    moveSurfaceToZone("files", "bottom");
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
    expect(activeSurfaceOfZone(state, "bottom")).toBe("files");
  });

  test("moving to the zone the surface already lives in activates it there", () => {
    registerPanels();
    activateSurface("info");
    moveSurfaceToZone("files", "right");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe("files");
  });

  test("a moved surface opens its target zone even from a closed source", () => {
    registerPanels();
    closeZone("right");
    moveSurfaceToZone("git", "bottom");
    const state = getSurfaceZonesState();
    expect(zoneOfSurface(state, "git")).toBe("bottom");
    expect(activeSurfaceOfZone(state, "bottom")).toBe("git");
  });

  test("placement follows moves and never stores the default zone", () => {
    registerPanels();
    moveSurfaceToZone("files", "bottom");
    let state = getSurfaceZonesState();
    expect(zoneOfSurface(state, "files")).toBe("bottom");
    expect(state.placement.files).toBe("bottom");
    expect(surfacesInZone(state, "bottom")).toEqual(["files"]);

    moveSurfaceToZone("files", "right");
    state = getSurfaceZonesState();
    expect(zoneOfSurface(state, "files")).toBe("right");
    expect(state.placement.files).toBeUndefined();
  });

  test("setSurfaceSize remembers a size per surface", () => {
    registerPanels();
    activateSurface("info");
    setSurfaceSize("info", { width: 420 });
    setSurfaceSize("files", { height: 220 });
    const state = getSurfaceZonesState();
    expect(sizeOfSurface(state, "info")).toEqual({ width: 420 });
    expect(sizeOfSurface(state, "files")).toEqual({ height: 220 });
  });

  test("setSurfaceSize ignores non-finite and non-positive values", () => {
    registerPanels();
    setSurfaceSize("info", { width: Number.NaN });
    setSurfaceSize("info", { height: -5 });
    expect(sizeOfSurface(getSurfaceZonesState(), "info")).toBeUndefined();
  });

  test("setHostSize remembers a size per host, apart from per-surface sizes", () => {
    registerPanels();
    setHostSize("right", { width: 512 });
    setSurfaceSize("info", { width: 420 });
    const state = getSurfaceZonesState();
    expect(sizeOfHost(state, "right")).toEqual({ width: 512 });
    expect(sizeOfSurface(state, "info")).toEqual({ width: 420 });
    // The host size merges axis by axis and ignores junk.
    setHostSize("right", { height: 300 });
    expect(sizeOfHost(getSurfaceZonesState(), "right")).toEqual({
      width: 512,
      height: 300,
    });
    setHostSize("right", { width: Number.NaN });
    expect(sizeOfHost(getSurfaceZonesState(), "right")?.width).toBe(512);
  });

  test("toggleZoneExpanded toggles only while the zone is open", () => {
    registerPanels();
    activateSurface("info");
    toggleZoneExpanded("right");
    expect(getSurfaceZonesState().zones.right.expanded).toBe(true);
    toggleZoneExpanded("right");
    expect(getSurfaceZonesState().zones.right.expanded).toBe(false);
  });

  test("expanding does nothing on a closed zone, and closing clears expanded", () => {
    registerPanels();
    toggleZoneExpanded("bottom");
    expect(getSurfaceZonesState().zones.bottom.expanded).toBe(false);

    activateSurface("info");
    toggleZoneExpanded("right");
    closeZone("right");
    const view = getSurfaceZonesState().zones.right;
    expect(view.isOpen).toBe(false);
    expect(view.expanded).toBe(false);
  });

  test("activation keeps the zone's expanded state when switching surfaces", () => {
    registerPanels();
    activateSurface("info");
    toggleZoneExpanded("right");
    activateSurface("files");
    expect(getSurfaceZonesState().zones.right.expanded).toBe(true);
  });

  test("requests for ids that are not surfaces are ignored", () => {
    registerPanels();
    activateSurface("sessions");
    activateSurface("ghost");
    moveSurfaceToZone("ghost", "bottom");
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
    expect(state.placement).toEqual({});
  });
});

describe("surfaceZonesStore tab model", () => {
  const T = TERMINAL_SURFACE_ID;
  const E = EDITOR_SURFACE_ID;
  const D = DIFF_SURFACE_ID;

  test("openSurface creates a center terminal and the center shows it; zones untouched", () => {
    registerPanels();
    openSurface(T, "s1");
    const state = getSurfaceZonesState();
    expect(centerActiveInstance(state)?.id).toBe("s1");
    expect(tabIdsOf("center")).toEqual([`${T}::s1`]);
    expect(activeSurfaceOfZone(state, "bottom")).toBeNull();
    expect(isZoneOpen(state, "right")).toBe(true);
  });

  test("openSurface homes a tab in the floating zone", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "float" });
    const state = getSurfaceZonesState();
    expect(tabIdsOf("float")).toEqual([`${E}::a.ts`]);
    expect(state.activeTab.float).toEqual({ surfaceId: E, id: "a.ts" });
    expect(visibleTab(state, "float")?.id).toBe("a.ts");
    // The floating zone takes no dock seat: the right zone keeps its surface.
    expect(activeSurfaceOfZone(state, "right")).toBe("info");
  });

  test("reopening an instance focuses it instead of duplicating", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "right" });
    openSurface(E, "b.ts", { home: "right" });
    openSurface(E, "a.ts", { home: "right" });
    const state = getSurfaceZonesState();
    expect(tabIdsOf("right")).toEqual([`${E}::a.ts`, `${E}::b.ts`]);
    expect(zoneActiveInstance(state, "right")?.id).toBe("a.ts");
  });

  test("openSurface defaults editor and diff tabs to the placed zone, else center", () => {
    registerPanels();
    // An instance surface's placement is a persisted fact (the rail's
    // zone-move only carries panels); seed it through the stored state.
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        version: 2,
        placement: { editor: "bottom" },
        zones: {
          right: { ...CLOSED_ZONE_VIEW },
          bottom: { ...CLOSED_ZONE_VIEW },
        },
        sizes: {},
        hostSizes: {},
        tabs: { right: [], bottom: [], center: [], float: [] },
        activeTab: {
          right: null,
          bottom: null,
          center: null,
          float: null,
        },
      }),
    );
    resetSurfaceZonesStoreForTests();
    openSurface(D, "d1");
    expect(hostOfTab(getSurfaceZonesState(), { surfaceId: D, id: "d1" })).toBe(
      "center",
    );
    openSurface(E, "a.ts");
    expect(
      hostOfTab(getSurfaceZonesState(), { surfaceId: E, id: "a.ts" }),
    ).toBe("bottom");
  });

  test("homeInstance moves a tab between hosts, appending to the target's order", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "right" });
    openSurface(E, "b.ts", { home: "right" });
    homeInstance(E, "b.ts", "center");
    let state = getSurfaceZonesState();
    expect(tabIdsOf("right")).toEqual([`${E}::a.ts`]);
    expect(tabIdsOf("center")).toEqual([`${E}::b.ts`]);
    expect(visibleTab(state, "center")?.id).toBe("b.ts");
    // The source falls to its remaining tab.
    expect(visibleTab(state, "right")?.id).toBe("a.ts");

    openSurface(E, "c.ts", { home: "center" });
    homeInstance(E, "c.ts", "right");
    state = getSurfaceZonesState();
    // Appended at the end of the target's mixed order.
    expect(tabIdsOf("right")).toEqual([`${E}::a.ts`, `${E}::c.ts`]);
    expect(tabIdsOf("center")).toEqual([`${E}::b.ts`]);
  });

  test("a host keeps one visible tab; activation swaps which one", () => {
    registerPanels();
    openSurface(T, "s1", { home: "bottom" });
    openSurface(T, "s2", { home: "bottom" });
    let state = getSurfaceZonesState();
    expect(zoneActiveInstance(state, "bottom")?.id).toBe("s2");
    activateInstance(T, "s1");
    state = getSurfaceZonesState();
    expect(zoneActiveInstance(state, "bottom")?.id).toBe("s1");
    // Both stay open behind the strip.
    expect(tabIdsOf("bottom")).toEqual([`${T}::s1`, `${T}::s2`]);
    expect(activeSurfaceOfZone(state, "bottom")).toBe(T);
  });

  test("closing a tab falls to the neighbor, then the zone falls forward and closes", () => {
    registerPanels();
    openSurface(T, "s1", { home: "bottom" });
    openSurface(T, "s2", { home: "bottom" });
    closeInstance(T, "s1");
    let state = getSurfaceZonesState();
    expect(zoneActiveInstance(state, "bottom")?.id).toBe("s2");
    closeInstance(T, "s2");
    state = getSurfaceZonesState();
    expect(isZoneOpen(state, "bottom")).toBe(false);
    expect(tabIdsOf("bottom")).toEqual([]);
  });

  test("closing the active tab mid-list falls to the tab now beside it", () => {
    registerPanels();
    openSurface(T, "s1", { home: "bottom" });
    openSurface(T, "s2", { home: "bottom" });
    openSurface(T, "s3", { home: "bottom" });
    activateInstance(T, "s2");
    closeInstance(T, "s2");
    const state = getSurfaceZonesState();
    expect(tabIdsOf("bottom")).toEqual([`${T}::s1`, `${T}::s3`]);
    // The pointer lands on the tab that took the closed one's place.
    expect(zoneActiveInstance(state, "bottom")?.id).toBe("s3");
  });

  test("closing the last center tab leaves the center empty", () => {
    registerPanels();
    openSurface(T, "s1");
    closeInstance(T, "s1");
    expect(centerActiveInstance(getSurfaceZonesState())).toBeNull();
  });

  test("reorderTabs reorders a host's mixed list across surfaces", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "right" });
    openSurface(T, "t1", { home: "right" });
    openSurface(D, "d1", { home: "right" });
    // Order: a.ts, t1, d1 — drag d1 over a.ts.
    reorderTabs("right", `${D}::d1`, `${E}::a.ts`);
    expect(tabIdsOf("right")).toEqual([`${D}::d1`, `${E}::a.ts`, `${T}::t1`]);
    // The active tab and homes are untouched by a reorder.
    expect(zoneActiveInstance(getSurfaceZonesState(), "right")?.id).toBe("d1");
  });

  test("mixed tabs share one strip: the zone lists every surface's tabs", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "right" });
    openSurface(D, "d1", { home: "right" });
    openSurface(T, "t1", { home: "right" });
    const state = getSurfaceZonesState();
    expect(tabIdsOf("right")).toEqual([`${E}::a.ts`, `${D}::d1`, `${T}::t1`]);
    expect(activeSurfaceOfZone(state, "right")).toBe(T);
    // Activating a file tab flips the zone's active surface to the editor's.
    activateInstance(E, "a.ts");
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "right")).toBe(E);
  });

  test("a panel replaces the visible pane while the active tab is retained", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "right" });
    activateSurface("git");
    let state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe("git");
    // The strip's tabs wait behind the panel: the pointer is retained.
    expect(state.activeTab.right).toEqual({ surfaceId: E, id: "a.ts" });
    expect(visibleTab(state, "right")).toBeNull();
    expect(zoneActiveInstance(state, "right")).toBeNull();
    // Activating the surface again returns to the same tab.
    activateSurface(E);
    state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBe(E);
    expect(zoneActiveInstance(state, "right")?.id).toBe("a.ts");
  });

  test("the rail reopen rule follows the most recently active zoned tab", () => {
    registerPanels();
    openSurface(T, "s1");
    openSurface(T, "s2");
    // Both are center-homed: the surface has no zone to toggle into.
    toggleSurface(T);
    expect(centerActiveInstance(getSurfaceZonesState())?.id).toBe("s2");

    homeInstance(T, "s1", "bottom");
    closeZone("bottom");
    activateInstance(T, "s2");
    toggleSurface(T);
    const state = getSurfaceZonesState();
    // s1 is the most recently active zoned terminal: the bottom zone opens
    // on it.
    expect(isZoneOpen(state, "bottom")).toBe(true);
    expect(zoneActiveInstance(state, "bottom")?.id).toBe("s1");
  });

  test("a zone emptied of tabs falls forward to a panel, or closes", () => {
    registerPanels();
    openSurface(E, "a.ts", { home: "right" });
    closeInstance(E, "a.ts");
    let state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(true);
    expect(activeSurfaceOfZone(state, "right")).toBe("info");

    openSurface(E, "b.ts", { home: "bottom" });
    closeInstance(E, "b.ts");
    state = getSurfaceZonesState();
    // The bottom zone holds no panel surface: it closes.
    expect(isZoneOpen(state, "bottom")).toBe(false);
  });

  test("hasZonedTab follows zone-homed tabs, not center ones", () => {
    registerPanels();
    openSurface(T, "s1");
    expect(hasZonedTab(getSurfaceZonesState(), T)).toBe(false);
    homeInstance(T, "s1", "bottom");
    expect(hasZonedTab(getSurfaceZonesState(), T)).toBe(true);
  });

  test("tabs survive the persistence round trip; a closed zone remembers its tab", () => {
    registerPanels();
    openSurface(T, "s1");
    openSurface(T, "s2", { home: "bottom" });
    closeZone("bottom");
    resetSurfaceZonesStoreForTests();
    const state = getSurfaceZonesState();
    expect(centerActiveInstance(state)?.id).toBe("s1");
    expect(tabIdsOf("bottom")).toEqual([`${T}::s2`]);
    // The closed bottom zone keeps the moved terminal for a restore…
    toggleZone("bottom");
    expect(zoneActiveInstance(getSurfaceZonesState(), "bottom")?.id).toBe("s2");
    // …while a restored activation still beats the persisted stamps.
    resetSurfaceZonesStoreForTests();
    activateInstance(T, "s1");
    expect(centerActiveInstance(getSurfaceZonesState())?.id).toBe("s1");
  });

  test("malformed tab lists are dropped or repaired on load", () => {
    registerPanels();
    const tabs: Record<string, unknown> = {
      right: [
        { surfaceId: "editor", id: "a.ts", lastActive: 5 },
        { surfaceId: "editor", id: "a.ts", lastActive: 9 }, // duplicate composite
        { surfaceId: "bogus", id: "x", lastActive: 1 }, // unknown surface
        { surfaceId: "terminal", id: "", lastActive: 1 }, // empty id
        { surfaceId: "diff", id: "b", lastActive: "x" }, // bad stamp
        "junk",
      ],
      nowhere: [{ surfaceId: "editor", id: "z", lastActive: 1 }],
    };
    localStorage.setItem(
      "ttyd-surface-zones",
      JSON.stringify({
        version: 2,
        placement: {},
        zones: {
          right: { isOpen: true, expanded: false, activeSurface: "editor" },
          bottom: { ...CLOSED_ZONE_VIEW },
        },
        sizes: {},
        hostSizes: {},
        tabs,
        activeTab: {
          right: { surfaceId: "editor", id: "a.ts" },
          bottom: { surfaceId: "editor", id: "gone" }, // dangling: nulled
          center: "junk",
        },
      }),
    );
    resetSurfaceZonesStoreForTests();
    const state = getSurfaceZonesState();
    // Duplicates collapse, unknown surfaces and empty ids drop, a bad
    // stamp falls to 0, and an unknown host key is ignored.
    expect(tabIdsOf("right")).toEqual([`${E}::a.ts`, `${D}::b`]);
    expect(zoneActiveInstance(state, "right")?.id).toBe("a.ts");
    expect(state.activeTab.bottom).toBeNull();
    expect(tabIdsOf("bottom")).toEqual([]);
  });
});

describe("left-rail park and return", () => {
  test("parking drops the surface from the layout and closes the zone showing it", () => {
    registerPanels();
    moveSurfaceToZone("files", "bottom");
    setSurfaceSize("files", { width: 420 });

    expect(parkSurfaceOnLeftRail("files")).toBe(true);

    const state = getSurfaceZonesState();
    expect(isLeftRailMember("files")).toBe(true);
    // No zone claims it and none can open on it.
    expect(isRegisteredSurface("files")).toBe(false);
    expect(state.placement.files).toBeUndefined();
    expect(isZoneOpen(state, "bottom")).toBe(false);
    expect(activeSurfaceOfZone(state, "bottom")).toBeNull();
    // Its remembered size stays for the return.
    expect(sizeOfSurface(state, "files")).toEqual({ width: 420 });
  });

  test("a parked panel keeps its size across a reload", () => {
    registerPanels();
    setSurfaceSize("git", { width: 380 });
    parkSurfaceOnLeftRail("git");

    resetSurfaceZonesStoreForTests();

    expect(sizeOfSurface(getSurfaceZonesState(), "git")).toEqual({
      width: 380,
    });
  });

  test("the rail refuses instance surfaces and unknown ids", () => {
    registerPanels();
    expect(parkSurfaceOnLeftRail(EDITOR_SURFACE_ID)).toBe(false);
    expect(parkSurfaceOnLeftRail("nope")).toBe(false);
    expect(isLeftRailMember(EDITOR_SURFACE_ID)).toBe(false);
  });

  test("returning a parked panel places it in the chosen zone, which opens on it", () => {
    registerPanels();
    setSurfaceSize("files", { width: 420 });
    parkSurfaceOnLeftRail("files");

    expect(returnSurfaceToZone("files", "bottom")).toBe(true);

    const state = getSurfaceZonesState();
    expect(isLeftRailMember("files")).toBe(false);
    expect(isRegisteredSurface("files")).toBe(true);
    expect(zoneOfSurface(state, "files")).toBe("bottom");
    expect(isZoneOpen(state, "bottom")).toBe(true);
    expect(activeSurfaceOfZone(state, "bottom")).toBe("files");
    // The zone reopens at the width the panel had.
    expect(sizeOfSurface(state, "files")).toEqual({ width: 420 });
  });

  test("returning a panel that was never parked changes nothing", () => {
    registerPanels();
    expect(returnSurfaceToZone("git", "bottom")).toBe(false);
    expect(zoneOfSurface(getSurfaceZonesState(), "git")).toBe("right");
  });
});
