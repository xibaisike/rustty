import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import { resetPaneContentForTests } from "../components/surface/SurfacePanes";
import { resetSurfaceZonesStoreForTests } from "../controller/SurfaceZonesController";
import { resetZoneDragForTests } from "../controller/ZoneDragController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * The rail's float drop: the panel opens as a 3:2 card centered in the
 * viewport, and its rail icon moves to the shell's bottom bar for the whole
 * pop-out. Geometry mirrors the rail zone-move tests: the workspace row spans
 * 300–1700, the rail sits at the right edge (x ≥ 1660), so the float target
 * (the row's middle, 870–1130 × 402–498) is outside the rail.
 */

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <svg data-icon={id} />,
  label: id,
  description: `${id} description`,
  content: () => <div data-testid={`panel-${id}`} />,
  position: "right",
});

const panels = [makePanel("info"), makePanel("files")];

const RAIL_LEFT = 1660;
const FLOAT_POINT = { x: 1000, y: 450 };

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
      if (this.closest(".ttyd-context-rail") !== null) {
        return asRect({ left: RAIL_LEFT, top: 400, width: 44, height: 200 });
      }
      return asRect({ left: 0, top: 0, width: 0, height: 0 });
    });
  const items = [
    ...container.querySelectorAll<HTMLElement>(".ttyd-context-rail__item"),
  ];
  items.forEach((el, i) => {
    el.getBoundingClientRect = () =>
      asRect({ left: RAIL_LEFT, top: 400 + i * 36, width: 28, height: 28 });
  });
  return spy;
}

/** Drive a dnd-kit drag: mouse events for the sensor, pointer events for the
 * zone gesture (both fire in a real browser). */
function dragIconToFloat(icon: HTMLElement) {
  fireEvent.mouseDown(icon, {
    button: 0,
    clientX: RAIL_LEFT + 14,
    clientY: 414,
  });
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
  fireEvent.mouseMove(icon, { clientX: FLOAT_POINT.x, clientY: FLOAT_POINT.y });
  act(() => {
    window.dispatchEvent(
      new MouseEvent("pointermove", {
        clientX: FLOAT_POINT.x,
        clientY: FLOAT_POINT.y,
        bubbles: true,
      }),
    );
  });
  fireEvent.mouseUp(icon, { clientX: FLOAT_POINT.x, clientY: FLOAT_POINT.y });
  act(() => {
    window.dispatchEvent(
      new MouseEvent("pointerup", {
        clientX: FLOAT_POINT.x,
        clientY: FLOAT_POINT.y,
        bubbles: true,
      }),
    );
  });
}

const floatingCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-floating-zone]`,
  );

async function waitForFloatingCard(zone: string): Promise<HTMLElement> {
  return waitFor(() => {
    const card = floatingCardOf(zone);
    if (!card) throw new Error(`${zone} floating card missing`);
    return card;
  });
}

async function waitForPill(zone: string): Promise<HTMLElement> {
  return waitFor(() => {
    const pill = document.querySelector<HTMLElement>(
      `[data-floating-pill="${zone}"]`,
    );
    if (!pill) throw new Error(`${zone} pill missing`);
    return pill;
  });
}

async function dragInfoToFloat(container: HTMLElement) {
  stubGeometry(container);
  dragIconToFloat(screen.getByRole("button", { name: "info" }));
  const card = await waitForFloatingCard("right");
  // dnd-kit suppresses the click that follows a completed drag for ~200ms.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 250));
  });
  return card;
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetZoneDragForTests();
  localStorage.clear();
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
  for (const panel of panels) registerSidebarPanel(panel);
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSurfaceZonesStoreForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("rail float drop presentation", () => {
  test("the popped-out panel opens 3:2, centered in the viewport", async () => {
    const { container } = render(<DockShell />);
    const card = await dragInfoToFloat(container);

    expect(card.querySelector('[data-testid="panel-info"]')).not.toBeNull();
    const width = Number.parseFloat(card.style.width);
    const height = Number.parseFloat(card.style.height);
    const x = Number.parseFloat(card.style.left);
    const y = Number.parseFloat(card.style.top);
    expect(Math.abs(width / height - 3 / 2)).toBeLessThan(0.01);
    expect(Math.abs(x + width / 2 - window.innerWidth / 2)).toBeLessThanOrEqual(
      1,
    );
    expect(
      Math.abs(y + height / 2 - window.innerHeight / 2),
    ).toBeLessThanOrEqual(1);
  });

  test("the rail icon moves to the bottom bar; the pill docks it back", async () => {
    const { container } = render(<DockShell />);
    await dragInfoToFloat(container);

    // The icon left the rail…
    expect(screen.queryByRole("button", { name: "info" })).toBeNull();
    // …for a pill naming the surface in the shell's one bottom bar.
    const pill = await waitForPill("surface:info");
    expect(document.querySelectorAll("[data-floating-bar]")).toHaveLength(1);
    expect(pill.textContent).toContain("info");
    // The other rail icons stay.
    expect(screen.getByRole("button", { name: "files" })).toBeTruthy();

    // The pill docks the panel back: the rail icon returns, the card docks.
    fireEvent.click(pill);
    await waitFor(() => expect(floatingCardOf("right")).toBeNull());
    expect(screen.getByRole("button", { name: "info" })).toBeTruthy();
    expect(document.querySelector("[data-floating-bar]")).toBeNull();
    expect(
      document.querySelector(
        '[data-context-zone="right"][data-context-panel-open] [data-testid="panel-info"]',
      ),
    ).not.toBeNull();
  });

  test("minimizing the pop-out keeps one pill; restore unminimizes, then docks", async () => {
    const { container } = render(<DockShell />);
    const card = await dragInfoToFloat(container);

    fireEvent.click(
      within(card).getByRole("button", { name: "Minimize panel" }),
    );
    await waitFor(() =>
      expect(card.getAttribute("data-floating-minimized")).toBe("true"),
    );
    // Still exactly one pill for the pop-out, not one per state.
    expect(
      document.querySelectorAll('[data-floating-pill="surface:info"]'),
    ).toHaveLength(1);

    // First click brings the floating card back, still popped out.
    fireEvent.click(await waitForPill("surface:info"));
    await waitFor(() =>
      expect(card.hasAttribute("data-floating-minimized")).toBe(false),
    );
    expect(floatingCardOf("right")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "info" })).toBeNull();

    // Second click docks it back into the zone and the rail.
    fireEvent.click(await waitForPill("surface:info"));
    await waitFor(() => expect(floatingCardOf("right")).toBeNull());
    expect(screen.getByRole("button", { name: "info" })).toBeTruthy();
  });
});
