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
  zoneOfSurface,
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
    rowWidth = 1000; // right (360) + left (360) leaves 280 < 400 for the dock
    renderArbiter({ sessionsOpen: true });
    expect(folds).toHaveLength(0);

    // files opens in the left zone while info holds the right.
    act(() => moveSurfaceToZone("files", "left"));

    expect(folds).toHaveLength(1);
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "left")).toBe(true);
    expect(isZoneOpen(state, "right")).toBe(true); // folding was enough
  });

  test("the sessions bar returns when the zone that took its room closes", () => {
    rowWidth = 1000;
    renderArbiter({ sessionsOpen: true });
    act(() => moveSurfaceToZone("files", "left"));
    expect(folds).toHaveLength(1);
    expect(unfolds).toHaveLength(0);

    act(() => closeZone("left"));

    expect(unfolds).toHaveLength(1);
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);
  });

  test("with the sessions bar already folded, the opposite zone gives way", () => {
    rowWidth = 1000;
    renderArbiter({ sessionsOpen: false });

    act(() => moveSurfaceToZone("files", "left"));

    // Both zones wanted room and there was no sessions bar to fold: the
    // zone opposite the opening one (right) closed.
    expect(folds).toHaveLength(0);
    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "left")).toBe(true);
    expect(isZoneOpen(state, "right")).toBe(false);
  });

  test("the displaced zone reopens when the displacing zone closes", () => {
    rowWidth = 1000;
    renderArbiter({ sessionsOpen: false });
    act(() => moveSurfaceToZone("files", "left"));
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);

    // The left zone closes: the room returns to the right zone it displaced.
    act(() => closeZone("left"));

    const state = getSurfaceZonesState();
    expect(isZoneOpen(state, "right")).toBe(true);
    // Its remembered surface (info) is what reopens.
    expect(state.zones.right.activeSurface).toBe("info");
  });

  test("a user's own sessions toggle is theirs to keep", () => {
    rowWidth = 1000;
    renderArbiter({ sessionsOpen: true });
    act(() => moveSurfaceToZone("files", "left"));
    expect(folds).toHaveLength(1);

    // The user reopens the sessions bar through their own path.
    act(() => userToggleSessions?.(true));

    // The zone closes; the arbiter no longer touches the sessions bar.
    act(() => closeZone("left"));
    expect(unfolds).toHaveLength(0);
  });

  test("narrowing below what fits both closes the later-opened zone; widening reopens it", () => {
    rowWidth = 1400; // both zones fit: 1400 - 720 = 680 ≥ 400
    renderArbiter({ sessionsOpen: false });

    // right (info) opens first at hydration; files opens in the left zone
    // second — the later-opened side.
    act(() => moveSurfaceToZone("files", "left"));
    const before = getSurfaceZonesState();
    expect(isZoneOpen(before, "left")).toBe(true);
    expect(isZoneOpen(before, "right")).toBe(true);

    // The window narrows below what fits both: the later-opened zone gives way.
    resizeTo(1000);

    const narrowed = getSurfaceZonesState();
    expect(isZoneOpen(narrowed, "left")).toBe(false);
    expect(isZoneOpen(narrowed, "right")).toBe(true);
    expect(zoneOfSurface(narrowed, "files")).toBe("left"); // placement intact

    // Room returns: the displaced zone reopens on its remembered surface.
    resizeTo(1400);

    const widened = getSurfaceZonesState();
    expect(isZoneOpen(widened, "left")).toBe(true);
    expect(widened.zones.left.activeSurface).toBe("files");
    expect(isZoneOpen(widened, "right")).toBe(true);
  });

  test("narrowing with one zone open folds the sessions bar; widening returns it", () => {
    rowWidth = 800; // right (360) leaves 440 ≥ 400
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

  test("a floating editor in the right zone asks the row for no room", () => {
    rowWidth = 1000;
    renderArbiter({ sessionsOpen: true });

    // Opening a file swaps the right zone to the editor, which floats as a
    // card over the row instead of taking a docked seat.
    act(() => openSurface(EDITOR_SURFACE_ID, "src/a.ts", { home: "right" }));
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(true);

    // Files opens in the left zone: 360 of 1000 leaves 640 ≥ 400, so the
    // sessions bar stays open only if the floating right card costs nothing.
    act(() => moveSurfaceToZone("files", "left"));

    expect(folds).toHaveLength(0);
    expect(isZoneOpen(getSurfaceZonesState(), "left")).toBe(true);
  });
});
