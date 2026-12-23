import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ZoneDropOverlay } from "../adapters/ZoneDropOverlay";
import {
  getSurfaceZonesState,
  homeInstance,
  hostOfTab,
  isZoneOpen,
  openSurface,
  resetSurfaceZonesStoreForTests,
  zoneOfSurface,
} from "../controller/SurfaceZonesController";
import {
  beginZoneDrag,
  getZoneDragState,
  resetZoneDragForTests,
  startZoneDragGesture,
} from "../controller/ZoneDragController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";
import {
  HOSTED_DROP_TARGETS,
  ZONED_DROP_TARGETS,
} from "../zone/zoneDropTargets";

/**
 * The gesture against a stubbed workspace: jsdom's getBoundingClientRect is
 * all zeros (which reads as "no workspace"), so the harness overrides it
 * per element with a real row/dock geometry.
 */

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => null,
  position: "right",
});

const makeLeftPanel = (id: string): SidebarPanelDef => ({
  ...makePanel(id),
  position: "left",
});

// Row: x 300–1700; dock column: x 700–1300 (full height). The targets tile
// the row evenly: the right x 1350–1700 at full height, the middle
// (x 650–1350) split at y 450 into the center above and the bottom below.
// The left quarter (x 300–650) is the left rail's drop target.
const ROW_RECT = { left: 300, top: 50, width: 1400, height: 800 };
const DOCK_RECT = { left: 700, top: 50, width: 600, height: 800 };

function stubWorkspaceRects() {
  const asRect = (rect: {
    left: number;
    top: number;
    width: number;
    height: number;
  }) => ({
    ...rect,
    x: rect.left,
    y: rect.top,
    right: rect.left + rect.width,
    bottom: rect.top + rect.height,
    toJSON: () => rect,
  });
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function (this: Element) {
      const attr = this.getAttribute("data-workspace-row");
      const dock = this.getAttribute("data-workspace-dock");
      const zone = this.getAttribute("data-context-zone");
      if (attr !== null) return asRect(ROW_RECT);
      if (dock !== null) return asRect(DOCK_RECT);
      if (zone === "right")
        return asRect({ left: 1300, top: 50, width: 400, height: 800 });
      if (zone === "bottom")
        return asRect({ left: 700, top: 610, width: 600, height: 240 });
      return asRect({ left: 0, top: 0, width: 0, height: 0 });
    },
  );
}

function WorkspaceHarness() {
  return (
    <div data-workspace-row>
      <div data-workspace-dock>
        <div data-context-zone="bottom" data-context-panel-open="false">
          <div data-zone-card />
        </div>
      </div>
      <div data-context-zone="right" data-context-panel-open="true">
        <div data-zone-card />
      </div>
      <ZoneDropOverlay />
    </div>
  );
}

const pointerAt = (x: number, y: number) => {
  act(() => {
    window.dispatchEvent(
      new MouseEvent("pointermove", { clientX: x, clientY: y, bubbles: true }),
    );
  });
};

beforeEach(() => {
  stubWorkspaceRects();
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneDragForTests();
  localStorage.clear();
  registerSidebarPanel(makeLeftPanel("sessions"));
  for (const id of ["info", "files", "git"]) {
    registerSidebarPanel(makePanel(id));
  }
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("zone drag gesture", () => {
  test("targets measured once at gesture start; hit-testing only flips the hovered target", () => {
    render(<WorkspaceHarness />);
    const gesture = startZoneDragGesture(
      { surfaceId: "files", label: "Files", from: "right" },
      (point) => point.x > 100, // "outside the rail"
    );

    // Inside the source: no targets yet.
    pointerAt(10, 100);
    expect(getZoneDragState().drag).toBeNull();

    // Outside: the two zones plus the float card appear (even quarters of
    // the row — a plain rail drag never offers the center or the rail).
    pointerAt(1500, 100);
    const drag = getZoneDragState().drag;
    expect(drag).not.toBeNull();
    expect(drag!.from).toBe("right");
    expect(
      document.querySelector('[data-zone-drop-target="right"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="bottom"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="float"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]'),
    ).toBeNull();

    // Hovering the right target lights only it.
    pointerAt(1500, 300);
    expect(getZoneDragState().hovered).toBe("right");
    expect(
      document.querySelector('[data-zone-drop-target="right"]')!.className,
    ).toContain("ttyd-zone-drop__target--active");
    expect(
      document.querySelector('[data-zone-drop-target="bottom"]')!.className,
    ).not.toContain("ttyd-zone-drop__target--active");

    act(() => {
      gesture.cancel();
    });
    expect(getZoneDragState().drag).toBeNull();
    expect(document.querySelector("[data-zone-drop]")).toBeNull();
  });

  test("a panel drag that offers the left rail paints it over the vacated quarter", () => {
    render(<WorkspaceHarness />);
    const onDrop = vi.fn();
    const gesture = startZoneDragGesture(
      {
        surfaceId: "info",
        label: "Info",
        from: "right",
        hosts: [...ZONED_DROP_TARGETS, "left-rail"],
        onDrop,
      },
      (point) => point.x > 100,
    );

    pointerAt(1500, 100);
    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]'),
    ).not.toBeNull();

    pointerAt(400, 300);
    expect(getZoneDragState().hovered).toBe("left-rail");
    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]')!.className,
    ).toContain("ttyd-zone-drop__target--active");

    expect(gesture.finish()).toBe(true);
    expect(onDrop).toHaveBeenCalledWith("left-rail");
  });

  test("a tab drag never offers the left rail", () => {
    render(<WorkspaceHarness />);
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    startZoneDragGesture(
      {
        surfaceId: `${EDITOR_SURFACE_ID}::a.ts`,
        label: "a.ts",
        from: "right",
        hosts: HOSTED_DROP_TARGETS,
        onDrop: () => {},
      },
      (point) => point.x > 100,
    );

    pointerAt(1500, 100);
    expect(
      document.querySelector('[data-zone-drop-target="left-rail"]'),
    ).toBeNull();
    pointerAt(400, 300);
    expect(getZoneDragState().hovered).toBeNull();
  });

  test("the float target dispatches the drop to its source override", () => {
    render(<WorkspaceHarness />);
    const onDrop = vi.fn();
    const gesture = startZoneDragGesture(
      {
        surfaceId: "info",
        label: "Info",
        from: "right",
        onDrop,
      },
      (point) => point.x > 100,
    );

    pointerAt(1500, 100);
    // The float card sits over the middle of the row.
    pointerAt(1000, 450);
    expect(getZoneDragState().hovered).toBe("float");
    expect(
      document.querySelector('[data-zone-drop-target="float"]')!.className,
    ).toContain("ttyd-zone-drop__target--active");

    expect(gesture.finish()).toBe(true);
    expect(onDrop).toHaveBeenCalledWith("float");
  });

  test("a completed gesture moves the surface and opens its target zone", () => {
    render(<WorkspaceHarness />);
    const before = getSurfaceZonesState();
    const rightWasOpen = isZoneOpen(before, "right");

    const gesture = startZoneDragGesture(
      { surfaceId: "info", label: "Info", from: "right" },
      (point) => point.x > 100,
    );
    // Drag out and drop on the bottom target.
    pointerAt(1500, 100);
    pointerAt(1000, 700);
    const landed = gesture.finish();

    expect(landed).toBe(true);
    const after = getSurfaceZonesState();
    expect(zoneOfSurface(after, "info")).toBe("bottom");
    expect(isZoneOpen(after, "bottom")).toBe(true);
    // The right zone closed with the surface that left it.
    expect(isZoneOpen(after, "right")).toBe(false);
    expect(rightWasOpen).toBe(true);
    expect(getZoneDragState().drag).toBeNull();
  });

  test("a cancelled drag changes nothing", () => {
    render(<WorkspaceHarness />);
    const before = getSurfaceZonesState();

    const gesture = startZoneDragGesture(
      { surfaceId: "info", label: "Info", from: "right" },
      (point) => point.x > 100,
    );
    // Drag out but release outside every target (over the center's quarter,
    // which a rail drag does not offer).
    pointerAt(1500, 100);
    pointerAt(1000, 200);
    const landed = gesture.finish();

    // The gesture ended (outside the source) but landed on no target.
    expect(landed).toBe(true);
    expect(getZoneDragState().drag).toBeNull();
    const after = getSurfaceZonesState();
    expect(zoneOfSurface(after, "info")).toBe(zoneOfSurface(before, "info"));
    expect(isZoneOpen(after, "right")).toBe(true);
    expect(isZoneOpen(after, "bottom")).toBe(false);
  });

  test("a rail drag never offers the center: its quarter hits nothing", () => {
    render(<WorkspaceHarness />);
    startZoneDragGesture(
      { surfaceId: "info", label: "Info", from: "right" },
      (point) => point.x > 100,
    );
    pointerAt(1500, 100);
    expect(
      document.querySelector('[data-zone-drop-target="center"]'),
    ).toBeNull();
    pointerAt(1000, 200);
    expect(getZoneDragState().hovered).toBeNull();
  });

  test("a tab drag offers all four hosts and drops a file tab on the center", () => {
    render(<WorkspaceHarness />);
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    expect(
      hostOfTab(getSurfaceZonesState(), {
        surfaceId: EDITOR_SURFACE_ID,
        id: "a.ts",
      }),
    ).toBe("right");

    const gesture = startZoneDragGesture(
      {
        surfaceId: `${EDITOR_SURFACE_ID}::a.ts`,
        label: "a.ts",
        from: "right",
        hosts: HOSTED_DROP_TARGETS,
        onDrop: (host) => {
          if (host !== "float" && host !== "left-rail") {
            homeInstance(EDITOR_SURFACE_ID, "a.ts", host);
          }
        },
      },
      (point) => point.x > 100,
    );
    pointerAt(1500, 100);
    // All four hosts and the float card appear, the center included.
    expect(
      document.querySelector('[data-zone-drop-target="center"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-zone-drop-target="float"]'),
    ).not.toBeNull();
    pointerAt(1000, 200);
    expect(getZoneDragState().hovered).toBe("center");
    const landed = gesture.finish();
    expect(landed).toBe(true);
    expect(
      hostOfTab(getSurfaceZonesState(), {
        surfaceId: EDITOR_SURFACE_ID,
        id: "a.ts",
      }),
    ).toBe("center");
  });

  test("a tab drag released outside every target changes nothing", () => {
    render(<WorkspaceHarness />);
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    const gesture = startZoneDragGesture(
      {
        surfaceId: `${EDITOR_SURFACE_ID}::a.ts`,
        label: "a.ts",
        from: "right",
        hosts: HOSTED_DROP_TARGETS,
        onDrop: (host) => {
          if (host !== "float" && host !== "left-rail") {
            homeInstance(EDITOR_SURFACE_ID, "a.ts", host);
          }
        },
      },
      (point) => point.x > 100,
    );
    // Left of the workspace row: outside every target.
    pointerAt(150, 200);
    expect(getZoneDragState().hovered).toBeNull();
    const landed = gesture.finish();
    expect(landed).toBe(true);
    expect(
      hostOfTab(getSurfaceZonesState(), {
        surfaceId: EDITOR_SURFACE_ID,
        id: "a.ts",
      }),
    ).toBe("right");
  });

  test("beginZoneDrag reports no workspace when the row is missing", () => {
    render(<div>no workspace here</div>);
    expect(
      beginZoneDrag({ surfaceId: "info", label: "Info", from: "right" }),
    ).toBe(false);
    expect(getZoneDragState().drag).toBeNull();
  });
});
