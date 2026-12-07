import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { ContextPanel } from "../adapters/ZoneFrame";
import {
  activateSurface,
  closeZone,
  getSurfaceZonesState,
  moveSurfaceToZone,
  openSurface,
  resetSurfaceZonesStoreForTests,
  setHostSize,
  sizeOfHost,
  sizeOfSurface,
  toggleZone,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { TERMINAL_SURFACE_ID } from "../surface/surfaceInstances";
import { onZoneResizeSettled } from "../zone/zoneResizeSettle";

const Panel =
  ({ id }: { id: string }) =>
  () => <div data-testid={`panel-${id}`}>{id} panel</div>;

const makePanel = (id: string): SidebarPanelDef => ({
  id,
  icon: <span>{id}-icon</span>,
  label: id,
  content: Panel({ id }),
  position: "right",
});

function registerPanels() {
  registerSidebarPanel({
    id: "sessions",
    icon: null,
    label: "Sessions",
    content: () => null,
    position: "left",
  });
  for (const id of ["info", "files", "search", "git"]) {
    registerSidebarPanel(makePanel(id));
  }
}

/** jsdom lacks ResizeObserver; stub it before each mount. */
function stubBrowserApis() {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
}

/** The shell's zone seating: row with side zones flanking the dock column. */
function renderZones() {
  return render(
    <div data-workspace-row>
      <ContextPanel zone="left" />
      <div data-workspace-dock>
        <div />
        <ContextPanel zone="bottom" />
      </div>
      <ContextPanel zone="right" />
    </div>,
  );
}

const asideOf = (container: HTMLElement, zone: string) =>
  container.querySelector(`[data-context-zone="${zone}"]`) as HTMLElement;

const sizeVarOf = (aside: HTMLElement) =>
  aside.style.getPropertyValue("--ttyd-zone-width");

/** Pointer events matching the activation id whatever jsdom provides. */
const dispatchWindowPointer = (type: string, clientX: number) => {
  const ctor =
    (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ??
    MouseEvent;
  window.dispatchEvent(
    new ctor(type, { clientX, bubbles: true }) as MouseEvent,
  );
};

/** Drag the right zone's resize handle from start to end and release. */
function dragResize(
  container: HTMLElement,
  startClientX: number,
  endClientX: number,
) {
  const handle = container.querySelector(
    '[data-context-zone="right"] [role="separator"]',
  ) as HTMLElement;
  fireEvent.pointerDown(handle, { clientX: startClientX });
  dispatchWindowPointer("pointermove", endClientX);
  dispatchWindowPointer("pointerup", endClientX);
}

async function waitForSettle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 220));
  });
}

/** One animation frame: the frame after a commit, where the settle notice lands. */
async function waitForFrame() {
  await act(async () => {
    await new Promise((resolve) => {
      window.requestAnimationFrame(() => resolve(null));
    });
  });
}

beforeEach(() => {
  stubBrowserApis();
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  registerPanels();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ContextPanel zone frame", () => {
  test("an open zone renders its active surface; a closed zone renders no content and no size", () => {
    const { container } = renderZones();
    const right = asideOf(container, "right");
    expect(right.getAttribute("data-context-panel-open")).toBe("true");
    expect(right.querySelector('[data-testid="panel-info"]')).not.toBeNull();

    const left = asideOf(container, "left");
    expect(left.getAttribute("data-context-panel-open")).toBe("false");
    expect(left.style.width).toBe("0px");
    expect(left.querySelector("[data-testid]")).toBeNull();
    const bottom = asideOf(container, "bottom");
    expect(bottom.style.height).toBe("0px");
    expect(bottom.querySelector("[data-testid]")).toBeNull();
  });

  test("activating a different surface in the zone swaps the content", () => {
    const { container } = renderZones();
    act(() => activateSurface("files"));
    const right = asideOf(container, "right");
    expect(right.querySelector('[data-testid="panel-info"]')).toBeNull();
    expect(right.querySelector('[data-testid="panel-files"]')).not.toBeNull();
    // The zone renders the newly activated surface's panel.
    expect(right.textContent).toContain("files");
  });

  test("closing the zone unmounts its surface cleanly", () => {
    const { container } = renderZones();
    const right = asideOf(container, "right");
    fireEvent.click(
      right.querySelector('[aria-label="Close panel"]') as HTMLElement,
    );
    expect(right.getAttribute("data-context-panel-open")).toBe("false");
    expect(container.querySelector('[data-testid="panel-info"]')).toBeNull();
  });

  test("a drag released below the minimum closes the zone", () => {
    const { container } = renderZones();
    // jsdom measures no area, so only the 320px minimum binds. The right
    // zone's handle faces the work area: dragging away from the window edge
    // (toward larger clientX) shrinks it.
    dragResize(container, 400, 800); // -400px from the 360px default
    expect(getSurfaceZonesState().zones.right.isOpen).toBe(false);
  });

  test("a drag to exactly the minimum keeps the zone at the minimum size", () => {
    const { container } = renderZones();
    dragResize(container, 400, 440); // 360 - 40 = 320, the minimum itself
    expect(getSurfaceZonesState().zones.right.isOpen).toBe(true);
    expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(320);
  });

  test("a drag beyond the work-area minimum clamps the zone to the ceiling", () => {
    const { container } = renderZones();
    const row = container.querySelector("[data-workspace-row]") as HTMLElement;
    // 1000px row: the zone may grow to 1000 - 400 (work-area minimum) = 600.
    Object.defineProperty(row, "clientWidth", {
      configurable: true,
      get: () => 1000,
    });
    dragResize(container, 200, 0); // +200 from the 360px default = 560… then +200 more
    expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(560);

    // A drag that would leave the dock less than its minimum clamps down.
    dragResize(container, 200, -1000);
    expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(600);
  });

  test("the deferred resize follow never applies per drag frame", () => {
    const { container } = renderZones();
    const handle = container.querySelector(
      '[data-context-zone="right"] [role="separator"]',
    ) as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 800 });
    // Many drag frames inside one follow interval: the CSS variable moves at
    // most once per 100ms (the aside reads it back, so assert it stays at the
    // pre-drag size until the follow fires).
    const aside = asideOf(container, "right");
    dispatchWindowPointer("pointermove", 500);
    dispatchWindowPointer("pointermove", 400);
    expect(sizeVarOf(aside)).toBe("360px");
    // Releasing applies the final size once.
    dispatchWindowPointer("pointerup", 400);
    expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(760);
  });

  test("the release announces the settle: a drag ending where the frame already is still refits", async () => {
    let notices = 0;
    const unsubscribe = onZoneResizeSettled(() => {
      notices += 1;
    });
    const { container } = renderZones();
    const aside = asideOf(container, "right");
    const handle = container.querySelector(
      '[data-context-zone="right"] [role="separator"]',
    ) as HTMLElement;

    fireEvent.pointerDown(handle, { clientX: 800 });
    dispatchWindowPointer("pointermove", 600); // +200 → 560
    await waitForSettle(); // the throttled follow step applies it
    // Mid-drag: the frame moves, the terminals are left alone, nothing announced.
    expect(sizeVarOf(aside)).toBe("560px");
    expect(notices).toBe(0);

    // Released without moving again, so the release size equals the one the
    // hosts already hold: nothing they observe can re-arm a refit, and the
    // notice is what makes the terminals fit.
    dispatchWindowPointer("pointerup", 600);
    expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(560);
    await waitForFrame();
    expect(notices).toBe(1);

    unsubscribe();
  });

  test.each(["pointercancel", "blur"] as const)(
    "a drag ended by %s announces the settle",
    async (end) => {
      let notices = 0;
      const unsubscribe = onZoneResizeSettled(() => {
        notices += 1;
      });
      const { container } = renderZones();
      const handle = container.querySelector(
        '[data-context-zone="right"] [role="separator"]',
      ) as HTMLElement;

      fireEvent.pointerDown(handle, { clientX: 800 });
      dispatchWindowPointer("pointermove", 600);
      if (end === "blur") {
        window.dispatchEvent(new Event("blur"));
      } else {
        dispatchWindowPointer(end, 600);
      }
      await waitForFrame();
      expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(560);
      expect(notices).toBe(1);

      unsubscribe();
    },
  );

  test("the zone's size persists per surface and restores when it returns", () => {
    const { container } = renderZones();
    dragResize(container, 800, 600); // +200 → 560
    expect(sizeOfSurface(getSurfaceZonesState(), "info")?.width).toBe(560);

    act(() => activateSurface("files"));
    const aside = asideOf(container, "right");
    // files has no remembered size: the zone opens at its default.
    expect(sizeVarOf(aside)).toBe("360px");

    act(() => activateSurface("info"));
    expect(sizeVarOf(aside)).toBe("560px");
  });

  test("while the zone shows tabs, its size is the host's: switching tabs never resizes", async () => {
    const { container } = renderZones();
    openSurface(TERMINAL_SURFACE_ID, "s2", { home: "right" });
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    await act(async () => {});
    const aside = asideOf(container, "right");

    // A drag while tabs show sizes the host itself.
    dragResize(container, 800, 600); // +200 → 560
    expect(sizeOfHost(getSurfaceZonesState(), "right")?.width).toBe(560);
    await act(async () => {});
    expect(sizeVarOf(aside)).toBe("560px");

    // Clicking another tab — of another instance even — keeps the size.
    fireEvent.click(
      aside.querySelector(`[data-zone-tab='${TERMINAL_SURFACE_ID}::s2']`)!,
    );
    expect(sizeVarOf(aside)).toBe("560px");
    fireEvent.click(
      aside.querySelector(`[data-zone-tab='${TERMINAL_SURFACE_ID}::s1']`)!,
    );
    expect(sizeVarOf(aside)).toBe("560px");
  });

  test("a host size dragged with tabs is remembered across close and reopen", async () => {
    const { container } = renderZones();
    openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    await act(async () => {});
    dragResize(container, 800, 600); // +200 → 560
    expect(sizeOfHost(getSurfaceZonesState(), "right")?.width).toBe(560);

    act(() => {
      closeZone("right");
    });
    act(() => {
      toggleZone("right");
    });
    const aside = asideOf(container, "right");
    // The zone reopened on its remembered tab, at the remembered host size.
    expect(sizeVarOf(aside)).toBe("560px");
    expect(getSurfaceZonesState().zones.right.activeSurface).toBe(
      TERMINAL_SURFACE_ID,
    );
  });

  test("a tab host's stored size applies without a drag", async () => {
    const { container } = renderZones();
    act(() => {
      setHostSize("right", { width: 480 });
    });
    act(() => {
      openSurface(TERMINAL_SURFACE_ID, "s1", { home: "right" });
    });
    await act(async () => {});
    expect(sizeVarOf(asideOf(container, "right"))).toBe("480px");
  });

  test("expand overlays the zone over the work area without resizing it", async () => {
    const { container } = renderZones();
    const aside = asideOf(container, "right");
    const expand = aside.querySelector(
      '[aria-label="Expand panel"]',
    ) as HTMLElement;
    fireEvent.click(expand);

    // A spacer holds the zone's docked seat; the zone floats over the work
    // area.
    expect(container.querySelector("[data-zone-spacer]")).not.toBeNull();
    expect(aside.className).toContain("ttyd-zone--overlaid");
    expect(aside.className).toContain("ttyd-zone--expanded");

    // Toggling again returns it to the layout; the spacer leaves once the
    // collapse animation settles.
    fireEvent.click(
      aside.querySelector('[aria-label="Collapse panel"]') as HTMLElement,
    );
    expect(aside.className).not.toContain("ttyd-zone--expanded");
    await waitForSettle();
    expect(container.querySelector("[data-zone-spacer]")).toBeNull();
  });

  test("Escape closes only the focused zone", () => {
    const { container } = renderZones();
    act(() => moveSurfaceToZone("files", "left"));
    const right = asideOf(container, "right");
    const left = asideOf(container, "left");

    // Escape inside the right zone closes the right zone only.
    fireEvent.keyDown(right, { key: "Escape" });
    expect(right.getAttribute("data-context-panel-open")).toBe("false");
    expect(left.getAttribute("data-context-panel-open")).toBe("true");
    expect(left.querySelector('[data-testid="panel-files"]')).not.toBeNull();

    // Escape with focus inside the left zone closes that one.
    fireEvent.keyDown(
      left.querySelector('[data-testid="panel-files"]') as HTMLElement,
      { key: "Escape" },
    );
    expect(left.getAttribute("data-context-panel-open")).toBe("false");
  });

  test("the frame takes focus when the zone opens", async () => {
    const { container } = renderZones();
    const left = asideOf(container, "left");
    act(() => moveSurfaceToZone("files", "left"));
    // Flush the requestAnimationFrame that focuses the frame.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(document.activeElement).toBe(left);
  });
});
