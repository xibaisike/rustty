import { beforeEach, describe, expect, test } from "vitest";
import {
  __resetActiveSessionSyncForTests,
  activeSessionOfZones,
  installActiveSessionSync,
  syncActiveSessionFromZones,
} from "../activeSessionSync";
import {
  __resetActiveSessionForTests,
  activeSessionApi,
} from "../controller/ActiveSessionController";
import {
  activateInstance,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import type { SurfaceZonesState } from "../models/SurfaceZonesModel";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  EDITOR_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";

const panel = (id: string): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  defaultZone: "right",
});

/** A minimal state with one tab per entry, stamped in the given order. */
function zonesWith(
  tabs: Array<{
    surfaceId: string;
    id: string;
    lastActive: number;
    host?: "center" | "left" | "right" | "bottom" | "float";
  }>,
): SurfaceZonesState {
  const hosts = {
    center: [],
    left: [],
    right: [],
    bottom: [],
    float: [],
  } as Record<
    string,
    Array<{ surfaceId: string; id: string; lastActive: number }>
  >;
  for (const { host = "center", ...tab } of tabs) hosts[host].push(tab);
  return {
    tabs: hosts,
    activeTab: {
      center: null,
      left: null,
      right: null,
      bottom: null,
      float: null,
    },
  } as unknown as SurfaceZonesState;
}

beforeEach(() => {
  window.localStorage.clear();
  __resetActiveSessionSyncForTests();
  __resetActiveSessionForTests();
  resetSurfaceZonesStoreForTests();
  resetSidebarRegistry();
  for (const id of ["sessions", "info", "files", "git"]) {
    registerSidebarPanel(panel(id));
  }
});

describe("active session derivation", () => {
  test("the newest terminal tab wins, whatever host it lives in", () => {
    expect(
      activeSessionOfZones(
        zonesWith([
          { surfaceId: TERMINAL_SURFACE_ID, id: "a", lastActive: 1 },
          {
            surfaceId: TERMINAL_SURFACE_ID,
            id: "b",
            lastActive: 3,
            host: "left",
          },
          {
            surfaceId: TERMINAL_SURFACE_ID,
            id: "c",
            lastActive: 2,
            host: "right",
          },
        ]),
      ),
    ).toBe("b");
  });

  test("non-terminal tabs never become the active session", () => {
    expect(
      activeSessionOfZones(
        zonesWith([
          { surfaceId: TERMINAL_SURFACE_ID, id: "a", lastActive: 1 },
          {
            surfaceId: EDITOR_SURFACE_ID,
            id: "src/x.ts",
            lastActive: 9,
            host: "right",
          },
          { surfaceId: "diff", id: "target", lastActive: 8, host: "right" },
        ]),
      ),
    ).toBe("a");
  });

  test("no terminal tab means no session to follow", () => {
    expect(activeSessionOfZones(zonesWith([]))).toBeNull();
    expect(
      activeSessionOfZones(
        zonesWith([
          { surfaceId: EDITOR_SURFACE_ID, id: "src/x.ts", lastActive: 1 },
        ]),
      ),
    ).toBeNull();
  });
});

describe("active session sync", () => {
  test("activating another session's tab re-publishes the active session", () => {
    openSurface(TERMINAL_SURFACE_ID, "s-a");
    openSurface(TERMINAL_SURFACE_ID, "s-b");
    installActiveSessionSync();
    // Installing publishes the state that already existed.
    expect(activeSessionApi.activeSessionId).toBe("s-b");

    activateInstance(TERMINAL_SURFACE_ID, "s-a");
    expect(activeSessionApi.activeSessionId).toBe("s-a");

    activateInstance(TERMINAL_SURFACE_ID, "s-b");
    expect(activeSessionApi.activeSessionId).toBe("s-b");
  });

  test("a terminal opened in a zone and an editor tab keep the session honest", () => {
    openSurface(TERMINAL_SURFACE_ID, "s-a");
    installActiveSessionSync();
    expect(activeSessionApi.activeSessionId).toBe("s-a");

    // An editor tab is not a session: it must not steal the active identity.
    openSurface(EDITOR_SURFACE_ID, "src/x.ts");
    expect(activeSessionApi.activeSessionId).toBe("s-a");

    // A terminal moved into a zone is still a session, and activating it counts.
    openSurface(TERMINAL_SURFACE_ID, "s-z", { home: "left" });
    expect(activeSessionApi.activeSessionId).toBe("s-z");
  });

  test("the sync writes only when the identity changed", () => {
    openSurface(TERMINAL_SURFACE_ID, "s-a");
    installActiveSessionSync();
    expect(activeSessionApi.activeSessionId).toBe("s-a");

    // Unrelated zone churn (an editor toggle) leaves the identity untouched.
    openSurface(EDITOR_SURFACE_ID, "src/y.ts");
    const before = activeSessionApi.activeSessionId;
    syncActiveSessionFromZones();
    expect(activeSessionApi.activeSessionId).toBe(before);
  });
});
