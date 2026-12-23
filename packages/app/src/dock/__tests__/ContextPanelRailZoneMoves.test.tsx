import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ContextPanelRail } from "../adapters/ContextRail";
import {
  activeSurfaceOfZone,
  getSurfaceZonesState,
  isRegisteredSurface,
  isZoneOpen,
  resetSurfaceZonesStoreForTests,
  zoneOfSurface,
} from "../controller/SurfaceZonesController";
import {
  getZoneDragState,
  resetZoneDragForTests,
} from "../controller/ZoneDragController";
import { loadActivePanels } from "../sidebarPersistence";
import { isLeftRailMember } from "../surface/leftRailMembership";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";

/**
 * Drag-out-to-zone vs in-rail reorder (task 4.2), against stubbed geometry:
 * the rail sits at x ≥ 900, the workspace row spans 300–1700 with the dock
 * column at 700–1300. A pointer that leaves the rail's left edge (x < 884)
 * turns the dnd-kit drag into a zone move — or, over the row's vacated left
 * quarter (x < 650), into a move to the left rail; one that stays inside
 * reorders.
 */

const makePanel = (id: string, icon?: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={icon ?? id} />,
  label: id,
  description: `${id} description`,
  content: () => null,
  position: "right",
});

const panels = [makePanel("info"), makePanel("files"), makePanel("git")];

const RAIL_LEFT = 900;

function stubGeometry(container: HTMLElement) {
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
  const spy = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockImplementation(function (this: Element) {
      if (this.getAttribute("data-workspace-row") !== null) {
        return asRect({ left: 300, top: 50, width: 1400, height: 800 });
      }
      if (this.getAttribute("data-workspace-dock") !== null) {
        return asRect({ left: 700, top: 50, width: 600, height: 800 });
      }
      const zone = this.getAttribute("data-context-zone");
      if (zone === "right")
        return asRect({ left: 1300, top: 50, width: 400, height: 800 });
      if (this.closest(".ttyd-context-rail") !== null) {
        // The rail column (and everything inside it, for dnd-kit's
        // measurements): a 44px strip at the screen's right edge.
        return asRect({ left: RAIL_LEFT, top: 400, width: 44, height: 200 });
      }
      return asRect({ left: 0, top: 0, width: 0, height: 0 });
    });
  // jsdom lays out nothing; give the sortable buttons the vertical stack the
  // collision detection needs.
  const items = [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
  ];
  items.forEach((el, i) => {
    el.getBoundingClientRect = () =>
      asRect({ left: RAIL_LEFT, top: 400 + i * 36, width: 28, height: 28 });
  });
  return spy;
}

function renderRailWorkspace() {
  const view = render(
    <div data-workspace-row>
      <div data-workspace-dock />
      <div data-context-zone="right" data-context-panel-open="true">
        <div data-zone-card />
      </div>
      <ContextPanelRail
        panels={panels}
        onTogglePanel={() => {}}
        registry={panels}
        savedOrder={[]}
        onReorder={(order) => {
          orderRef.current = order;
        }}
      />
    </div>,
  );
  stubGeometry(view.container);
  return view;
}

const orderRef = { current: null as string[] | null };

const railIcon = (label: string) =>
  screen.getByRole("button", { name: label }) as HTMLElement;

/** Drive a dnd-kit drag: mouse events for the sensor, pointer events for the
 * zone gesture (both fire in a real browser). */
function dragWithPointer(
  icon: HTMLElement,
  points: Array<{ x: number; y: number }>,
) {
  fireEvent.mouseDown(icon, {
    button: 0,
    clientX: RAIL_LEFT + 14,
    clientY: 414,
  });
  // Cross the sensor's 8px activation distance (still inside the rail).
  fireEvent.mouseMove(icon, { clientX: RAIL_LEFT + 6, clientY: 420 });
  act(() => {
    window.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: RAIL_LEFT + 6,
        clientY: 420,
        bubbles: true,
      }),
    );
  });
  for (const point of points) {
    fireEvent.mouseMove(icon, { clientX: point.x, clientY: point.y });
    act(() => {
      window.dispatchEvent(
        new MouseEvent("pointermove", {
          clientX: point.x,
          clientY: point.y,
          bubbles: true,
        }),
      );
    });
  }
  fireEvent.mouseUp(icon, {
    clientX: points.at(-1)!.x,
    clientY: points.at(-1)!.y,
  });
  act(() => {
    window.dispatchEvent(
      new MouseEvent("pointerup", {
        clientX: points.at(-1)!.x,
        clientY: points.at(-1)!.y,
        bubbles: true,
      }),
    );
  });
}

const openMenu = async (): Promise<HTMLElement> =>
  waitFor(() => {
    const el = document.querySelector('[data-slot="dropdown-menu-content"]');
    if (!el) throw new Error("context menu not open");
    return el as HTMLElement;
  });

const menuItems = (menu: HTMLElement): HTMLElement[] => [
  ...menu.querySelectorAll<HTMLElement>(
    "div[role^='menuitem'], [role='menuitem'], button",
  ),
];

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneDragForTests();
  localStorage.clear();
  orderRef.current = null;
  for (const panel of panels) registerSidebarPanel(panel);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("rail drag-out vs in-rail reorder", () => {
  test("a drag that leaves the rail moves the surface to the hovered zone", async () => {
    renderRailWorkspace();
    const icon = railIcon("info");

    // Out past the rail's edge, over the bottom target, release.
    dragWithPointer(icon, [
      { x: 800, y: 300 },
      { x: 800, y: 700 },
    ]);

    expect(zoneOfSurface(getSurfaceZonesState(), "info")).toBe("bottom");
    expect(isZoneOpen(getSurfaceZonesState(), "bottom")).toBe(true);
    // The right zone closed with the surface that left it.
    expect(isZoneOpen(getSurfaceZonesState(), "right")).toBe(false);
    // The rail did not reorder.
    expect(orderRef.current).toBeNull();
    expect(getZoneDragState().drag).toBeNull();
  });

  test("a drag onto the vacated left quarter parks the panel on the left rail", async () => {
    renderRailWorkspace();
    const icon = railIcon("info");

    dragWithPointer(icon, [
      { x: 1000, y: 300 },
      { x: 400, y: 300 },
    ]);

    expect(isLeftRailMember("info")).toBe(true);
    // It left the zone layout: no zone claims it and none can open on it.
    expect(isRegisteredSurface("info")).toBe(false);
    const state = getSurfaceZonesState();
    expect(activeSurfaceOfZone(state, "right")).toBeNull();
    expect(isZoneOpen(state, "right")).toBe(false);
    expect(isZoneOpen(state, "bottom")).toBe(false);
    // The rail did not reorder.
    expect(orderRef.current).toBeNull();
    expect(getZoneDragState().drag).toBeNull();
  });

  test("a drag that stays inside the rail reorders and moves nothing", async () => {
    renderRailWorkspace();
    const icon = railIcon("info");

    // Straight down onto git's icon, never leaving the rail.
    dragWithPointer(icon, [
      { x: RAIL_LEFT + 14, y: 460 },
      { x: RAIL_LEFT + 14, y: 486 },
    ]);

    // A reorder happened…
    await waitFor(() => expect(orderRef.current).not.toBeNull());
    // …and no surface moved.
    const state = getSurfaceZonesState();
    expect(zoneOfSurface(state, "info")).toBe("right");
    expect(zoneOfSurface(state, "files")).toBe("right");
    expect(isZoneOpen(state, "right")).toBe(true);
    expect(isZoneOpen(state, "bottom")).toBe(false);
    expect(isLeftRailMember("info")).toBe(false);
  });
});

describe("rail icon move menu", () => {
  test("right-click offers the other zone and the rail, and each performs its move", async () => {
    renderRailWorkspace();
    const icon = railIcon("files");
    fireEvent.contextMenu(icon);

    // The menu offers what files is not in: the bottom zone and the rail.
    const menu = await openMenu();
    expect(menuItems(menu).map((el) => el.textContent)).toEqual([
      "Move to bottom zone",
      "Move to left rail",
    ]);

    fireEvent.click(menuItems(menu)[0] as HTMLElement);
    await waitFor(() =>
      expect(zoneOfSurface(getSurfaceZonesState(), "files")).toBe("bottom"),
    );
    expect(isZoneOpen(getSurfaceZonesState(), "bottom")).toBe(true);

    // The menu closes after the move; right-click again for the rail move.
    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="dropdown-menu-content"]'),
      ).toBeNull(),
    );
    fireEvent.contextMenu(railIcon("files"));
    const second = await openMenu();
    expect(menuItems(second).map((el) => el.textContent)).toEqual([
      "Move to right zone",
      "Move to left rail",
    ]);

    fireEvent.click(menuItems(second)[1] as HTMLElement);
    await waitFor(() => expect(isLeftRailMember("files")).toBe(true));
    const state = getSurfaceZonesState();
    expect(isRegisteredSurface("files")).toBe(false);
    expect(isZoneOpen(state, "bottom")).toBe(false);
  });

  test("the rail persists no order when moves happen through the menu", async () => {
    renderRailWorkspace();
    fireEvent.contextMenu(railIcon("git"));
    const menu = await openMenu();
    const bottomItem = menuItems(menu).find(
      (el) => el.textContent === "Move to bottom zone",
    );
    fireEvent.click(bottomItem as HTMLElement);

    await waitFor(() =>
      expect(zoneOfSurface(getSurfaceZonesState(), "git")).toBe("bottom"),
    );
    expect(loadActivePanels().rightOrder).toBeUndefined();
  });
});
