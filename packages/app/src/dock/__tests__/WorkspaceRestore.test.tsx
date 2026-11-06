import { cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import {
  getSurfaceZonesState,
  hostTabs,
  openSurface,
  reorderTabs,
  resetSurfaceZonesStoreForTests,
  tabsOfSurface,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import {
  EDITOR_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../surface/surfaceInstances";
import {
  fetchSessionNames,
  restoreWorkspace,
} from "../surface/workspaceRestore";
import { getZoneBody, resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * Workspace persistence (task 6.1): the arrangement (center tab order and
 * active tab, terminal/editor instances, homes, zone tabs) survives a reload,
 * a persisted session whose server twin died is dropped, and the old
 * (inert) hash layout is simply absent.
 */

let mounts = 0;

function TermProbe({ instanceId }: { instanceId: string }) {
  const [created] = useState(() => ++mounts);
  return (
    <input aria-label={`probe ${instanceId}`} defaultValue={`#${created}`} />
  );
}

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
  for (const id of [
    "info",
    "files",
    "search",
    "git",
    "editor",
    "diff",
    "terminal",
  ]) {
    registerSidebarPanel(makePanel(id));
  }
}

function stubApis() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  class RO {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", RO);
}

/** Simulate a reload: drop the module store so it re-hydrates from storage. */
function reload() {
  cleanup();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
}

beforeEach(() => {
  mounts = 0;
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  stubApis();
  registerPanels();
  registerPaneContent(TERMINAL_SURFACE_ID, (id) => (
    <TermProbe instanceId={id} />
  ));
  registerPaneContent(EDITOR_SURFACE_ID, (path) => (
    <TermProbe instanceId={path} />
  ));
});

afterEach(() => {
  cleanup();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSidebarRegistry();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("workspace persistence", () => {
  test("a reload restores the full arrangement: tabs, order, active, homes, zones", () => {
    openSurface(TERMINAL_SURFACE_ID, "s1");
    openSurface(TERMINAL_SURFACE_ID, "s2");
    openSurface(TERMINAL_SURFACE_ID, "s3", { home: "bottom" });
    reorderTabs(
      "center",
      `${TERMINAL_SURFACE_ID}::s1`,
      `${TERMINAL_SURFACE_ID}::s2`,
    ); // order: s2, s1, s3
    openSurface(EDITOR_SURFACE_ID, "docs/a.md", { home: "right" });

    reload();
    render(<DockShell />);

    // Center: order and the active tab survive.
    const centerOrder = [
      ...document.querySelectorAll<HTMLElement>(
        '[data-zone-tabs="center"] [data-zone-tab]',
      ),
    ].map((el) => el.getAttribute("data-zone-tab"));
    expect(centerOrder).toEqual([
      `${TERMINAL_SURFACE_ID}::s2`,
      `${TERMINAL_SURFACE_ID}::s1`,
    ]);
    expect(
      document
        .querySelector(`[data-zone-tab='${TERMINAL_SURFACE_ID}::s2']`)
        ?.getAttribute("aria-selected"),
    ).toBe("true"); // s2 was the most recently active center terminal
    expect(
      (getZoneBody("center") as HTMLElement).contains(
        document.querySelector("[data-pane-id='s2']"),
      ),
    ).toBe(true);
    // Bottom: the zoned terminal restored, zone open on the surface.
    const bottomBody = document.querySelector(
      '[data-context-zone="bottom"] .ttyd-zone__body',
    );
    expect(bottomBody?.querySelector("[data-pane-id='s3']")).not.toBeNull();
    // Right: the open file restored as an editor tab.
    expect(
      document.querySelector(
        `[data-context-zone="right"] [data-zone-tab="${EDITOR_SURFACE_ID}::docs/a.md"]`,
      ),
    ).not.toBeNull();
  });

  test("a persisted session that no longer exists is dropped; the rest restores", async () => {
    openSurface(TERMINAL_SURFACE_ID, "alive");
    openSurface(TERMINAL_SURFACE_ID, "dead", { home: "bottom" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ sessions: [{ name: "alive" }] })),
    );

    reload();
    await restoreWorkspace(fetchSessionNames);
    render(<DockShell />);

    const state = getSurfaceZonesState();
    expect(
      tabsOfSurface(state, TERMINAL_SURFACE_ID).map((tab) => tab.id),
    ).toEqual(["alive"]);
    expect(document.querySelector("[data-pane-id='dead']")).toBeNull();
    // The dead tab left its host's list; the bottom zone showed only it: it closed.
    expect(state.tabs.bottom).toEqual([]);
    expect(state.zones.bottom.isOpen).toBe(false);
    // The survivor restored where it lived.
    expect(document.querySelector("[data-pane-id='alive']")).not.toBeNull();
  });

  test("a dead session's tab leaves a mixed host list and the sibling takes over", async () => {
    openSurface(TERMINAL_SURFACE_ID, "alive", { home: "bottom" });
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "bottom" });
    openSurface(TERMINAL_SURFACE_ID, "dead", { home: "bottom" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ sessions: [{ name: "alive" }] })),
    );

    reload();
    await restoreWorkspace(fetchSessionNames);

    const state = getSurfaceZonesState();
    expect(
      hostTabs(state, "bottom").map((tab) => `${tab.surfaceId}::${tab.id}`),
    ).toEqual([`${TERMINAL_SURFACE_ID}::alive`, `${EDITOR_SURFACE_ID}::a.ts`]);
    // The zone still shows a tab: the first surviving one.
    expect(state.zones.bottom.isOpen).toBe(true);
  });

  test("the old inert hash layout is simply absent — a fresh boot just shows the overlay", () => {
    window.location.hash = "%7B%22junk%22%3Anull%7D"; // the shape the deleted serializer wrote
    reload();
    render(<DockShell />);
    const state = getSurfaceZonesState();
    // Nothing restores from the hash; the fresh arrangement applies.
    expect(state.tabs).toEqual({
      left: [],
      right: [],
      bottom: [],
      center: [],
      float: [],
    });
    expect(document.querySelector("#ttyd-dock")).toBeNull();
    expect(document.querySelector("[data-welcome-overlay]")).not.toBeNull();
  });

  test("editor instances survive reload even when no session list is consulted", async () => {
    openSurface(EDITOR_SURFACE_ID, "src/a.ts");
    openSurface(EDITOR_SURFACE_ID, "src/b.ts");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ sessions: [] })),
    );
    reload();
    await restoreWorkspace(fetchSessionNames);
    expect(
      tabsOfSurface(getSurfaceZonesState(), EDITOR_SURFACE_ID).map(
        (tab) => tab.id,
      ),
    ).toEqual(["src/a.ts", "src/b.ts"]);
  });
});
