import { act, cleanup, render } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ZoneFitArbiter } from "../adapters/ZoneFitArbiter";
import {
  closeZone,
  getSurfaceZonesState,
  isZoneOpen,
  moveSurfaceToZone,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";

/**
 * The arbiter against a resizing container (task 5.1): the row's width is a
 * stubbed getter the test drives, and the ResizeObserver stub lets the test
 * deliver resize events by hand.
 */

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  position: "right",
});

let rowWidth = 1600;
let resizeCallback: (() => void) | null = null;
const folds: number[] = [];
const unfolds: number[] = [];
let userToggleSessions: ((open: boolean) => void) | null = null;

/**
 * The shell's wiring, stateful: the arbiter's folds and unfolds flow back
 * into `sessionsOpen`, and the user's own toggles go around it.
 */
function ArbiterHarness({ initialOpen }: { initialOpen: boolean }) {
  const [open, setOpen] = useState(initialOpen);
  userToggleSessions = setOpen;
  return (
    <ZoneFitArbiter
      sessionsOpen={open}
      sessionsWidth={240}
      onFoldSessions={() => {
        folds.push(Date.now());
        setOpen(false);
      }}
      onUnfoldSessions={() => {
        unfolds.push(Date.now());
        setOpen(true);
      }}
    />
  );
}

function renderArbiter({
  sessionsOpen = true,
}: {
  sessionsOpen?: boolean;
} = {}) {
  folds.length = 0;
  unfolds.length = 0;
  const row = document.createElement("div");
  row.setAttribute("data-workspace-row", "");
  document.body.appendChild(row);
  Object.defineProperty(row, "clientWidth", {
    configurable: true,
    get: () => rowWidth,
  });

  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal(
    "ResizeObserver",
    class extends ResizeObserverStub {
      constructor(callback: () => void) {
        super();
        resizeCallback = callback;
      }
    },
  );

  const view = render(<ArbiterHarness initialOpen={sessionsOpen} />, {
    container: document.body.appendChild(document.createElement("div")),
  });
  return { view, row };
}

/** Drive a resize through the observer, as the browser would. */
function resizeTo(width: number) {
  rowWidth = width;
  act(() => {
    resizeCallback?.();
  });
}

beforeEach(() => {
  rowWidth = 1600;
  resizeCallback = null;
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  registerSidebarPanel(makePanel("info"));
  registerSidebarPanel(makePanel("files"));
  registerSidebarPanel(makePanel("git"));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  document
    .querySelectorAll("[data-workspace-row]")
    .forEach((el) => el.remove());
});

describe("ZoneFitArbiter against a resizing container", () => {
  test("an opening side zone that starves the work area folds the sessions bar first", () => {
    rowWidth = 700; // the zone's 360 leaves 340 < 400 for the dock
    renderArbiter({ sessionsOpen: true });
    act(() => closeZone("right"));
    expect(folds).toHaveLength(0);

    // files opens in the side zone.
    act(() => moveSurfaceToZone("files", "right"));

    expect(folds).toHaveLength(1);
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(true); // folding was enough
  });

  test("with the sessions bar already folded, the side zone gives way", () => {
    rowWidth = 600; // 600 - 360 = 240 < 400, with nothing left to fold
    renderArbiter({ sessionsOpen: false });
    act(() => closeZone("right"));

    act(() => moveSurfaceToZone("files", "right"));

    expect(folds).toHaveLength(0);
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);
  });

  test("the sessions bar returns when the zone that folded it closes", () => {
    rowWidth = 700;
    renderArbiter({ sessionsOpen: true });
    act(() => closeZone("right"));
    act(() => moveSurfaceToZone("files", "right"));
    expect(folds).toHaveLength(1);
    expect(unfolds).toHaveLength(0);

    act(() => closeZone("right"));

    expect(unfolds).toHaveLength(1);
  });

  test("a user's own sessions toggle is theirs to keep", () => {
    rowWidth = 700;
    renderArbiter({ sessionsOpen: true });
    act(() => closeZone("right"));
    act(() => moveSurfaceToZone("files", "right"));
    expect(folds).toHaveLength(1);

    // The user reopens the sessions bar through their own path.
    act(() => userToggleSessions?.(true));

    // The zone closes; the arbiter no longer touches the sessions bar.
    act(() => closeZone("right"));
    expect(unfolds).toHaveLength(0);
  });

  test("narrowing closes the side zone; widening reopens it", () => {
    rowWidth = 1000; // 1000 - 360 = 640 ≥ 400
    renderArbiter({ sessionsOpen: false });
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);

    resizeTo(600);

    const narrowed = getSurfaceZonesState();
    expect(isZoneOpen(narrowed, "right")).toBe(false);

    // Room returns: the displaced zone reopens on its remembered surface.
    resizeTo(1000);

    const widened = getSurfaceZonesState();
    expect(isZoneOpen(widened, "right")).toBe(true);
    expect(widened.zones.right.activeSurface).toBe("info");
  });

  test("pieces return in order: the sessions bar first, then the displaced zone", () => {
    rowWidth = 1000;
    renderArbiter({ sessionsOpen: true });

    // 500px: the bar must fold AND the zone must give way.
    resizeTo(500);
    expect(folds).toHaveLength(1);
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);

    // 700px: the bar fits back (700 - 240 ≥ 400), the zone does not yet
    // (700 - 360 < 400).
    resizeTo(700);
    expect(unfolds).toHaveLength(1);
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);

    // 800px: the displaced zone fits back.
    resizeTo(800);
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);
  });

  test("narrowing with one zone open folds the sessions bar; widening returns it", () => {
    rowWidth = 800; // the zone's 360 leaves 440 ≥ 400
    renderArbiter({ sessionsOpen: true });

    resizeTo(700); // 340 < 400: the sessions bar folds (240 → 580 ≥ 400)
    expect(folds).toHaveLength(1);

    // The row width the fold itself produced (700 + 240): the bar must NOT
    // come back there — reopening it would shrink the row right back below
    // what fits, folding it again (the oscillation guard).
    resizeTo(940);
    expect(unfolds).toHaveLength(0);
    expect(folds).toHaveLength(1);

    // Room genuinely returns: the bar reopens once and stays.
    resizeTo(1010); // 1010 - 240 - 360 = 410 ≥ 400
    expect(unfolds).toHaveLength(1);
    resizeTo(1010);
    expect(unfolds).toHaveLength(1);
  });

  test("a floating editor in the side zone asks the row for no room", () => {
    rowWidth = 700;
    renderArbiter({ sessionsOpen: true });
    act(() => closeZone("right"));

    // Opening a file swaps the zone to the editor, which floats as a card
    // over the row instead of taking a docked seat: 700 of 700 leaves the
    // work area its minimum, so the sessions bar stays.
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" }));

    expect(folds).toHaveLength(0);
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);
  });
});
