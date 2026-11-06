import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import {
  resetRailPeekForTests,
  useRailPeekController,
} from "../controller/RailPeekController";
import {
  closeZone,
  getSurfaceZonesState,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import { loadActivePanels } from "../sidebarPersistence";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

const ZONES_KEY = "ttyd-surface-zones";
const SIDEBAR_KEY = "ttyd-sidebar-active";

/** How many times a panel's content mounted: a preview must not remount the
 * docked one, and must not keep mounting its own across a single hover. */
const mounts: Record<string, number> = {};

const Panel =
  ({ id }: { id: string }) =>
  () => {
    useEffect(() => {
      mounts[id] = (mounts[id] ?? 0) + 1;
    }, []);
    return <div data-testid={`panel-${id}`}>{id} panel</div>;
  };

const makePanel = (
  id: string,
  position?: "left" | "right",
): SidebarPanelDef => ({
  id,
  icon: <span>{id}-icon</span>,
  label: id,
  description: `${id} description`,
  content: Panel({ id }),
  position,
});

/** jsdom lacks matchMedia/ResizeObserver; stub both before each mount. */
function stubBrowserApis() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation(() => ({
      matches: false,
      media: "(max-width: 599px)",
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
}

/**
 * Renders the shell inside an app root, the way index.html does. The peek
 * guards tell a portalled popup from the page by that root: a press inside
 * `#root` is the page, a press in an element outside it is a menu or dialog.
 */
function renderShell() {
  return render(
    <div id="root">
      <DockShell />
    </div>,
  );
}

const railIcon = (container: HTMLElement, label: string) =>
  container.querySelector(
    `.ttyd-context-rail__item[aria-label="${label}"]`,
  ) as HTMLButtonElement;

const card = (container: HTMLElement) =>
  container.querySelector("[data-rail-peek]") as HTMLElement | null;

function hover(container: HTMLElement, label: string) {
  fireEvent.pointerEnter(railIcon(container, label), { pointerType: "mouse" });
}

/** The dwell, the grace and the slide are all timers: run them inside act. */
function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

function registerPanels() {
  registerSidebarPanel(makePanel("sessions", "left"));
  registerSidebarPanel(makePanel("info", "right"));
  registerSidebarPanel(makePanel("files", "right"));
  registerSidebarPanel(makePanel("git", "right"));
  registerSidebarPanel(makePanel(EDITOR_SURFACE_ID, "right"));
  registerPaneContent(EDITOR_SURFACE_ID, () => null);
}

beforeEach(() => {
  vi.useFakeTimers();
  stubBrowserApis();
  // The peek model is a shared singleton: every mount starts from a clean one.
  resetRailPeekForTests();
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  localStorage.clear();
  for (const key of Object.keys(mounts)) delete mounts[key];
  registerPanels();
});

afterEach(() => {
  cleanup();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("rail hover preview", () => {
  test("a mouse resting on an icon floats that panel over the work area", () => {
    const { container } = renderShell();

    hover(container, "files");
    expect(card(container)).toBeNull();

    advance(400);
    const peek = card(container)!;
    expect(peek.dataset.railPeekSurface).toBe("files");
    expect(peek.dataset.railPeekZone).toBe("right");
    expect(peek.dataset.railPeekPhase).toBe("in");
    expect(within(peek, "panel-files")).toBeTruthy();
    // The card floats at the zone it lives in, from inside the workspace row
    // — the same positioning context an expanded zone overlays — and inside
    // the context rail's column, the edge it fuses with (contextPanelRail.scss).
    expect(
      container.querySelector("[data-workspace-row]")!.contains(peek),
    ).toBe(true);
    expect(
      container.querySelector(".ttyd-context-column")!.contains(peek),
    ).toBe(true);
  });

  test("a pass-through hover shows no panel, only the dwell shows one", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(200);
    fireEvent.pointerLeave(railIcon(container, "files"));
    advance(2000);
    expect(card(container)).toBeNull();
    expect(mounts["files"]).toBeUndefined();
  });

  test("only a mouse previews: a touch press is a click, not a hover", () => {
    const { container } = renderShell();

    fireEvent.pointerEnter(railIcon(container, "files"), {
      pointerType: "touch",
    });
    advance(1000);
    expect(card(container)).toBeNull();
  });

  test("a surface already on screen is never previewed", () => {
    // Fresh profile: the right zone is open on info — it is on screen.
    const { container } = renderShell();

    hover(container, "info");
    advance(1000);
    expect(card(container)).toBeNull();
    expect(within(container, "panel-info")).toBeTruthy();
  });

  test("a multi-instance surface is never previewed", () => {
    openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "right" });
    const { container } = renderShell();

    hover(container, EDITOR_SURFACE_ID);
    advance(1000);
    expect(card(container)).toBeNull();
  });

  test("previewing leaves the zone layout exactly as it was", () => {
    const { container } = renderShell();
    const stateBefore = JSON.stringify(getSurfaceZonesState());
    const persistedBefore = localStorage.getItem(ZONES_KEY);
    const dockedMounts = mounts["info"] ?? 0;

    hover(container, "files");
    advance(400);
    expect(card(container)).not.toBeNull();

    fireEvent.pointerLeave(railIcon(container, "files"));
    advance(300);
    fireEvent.animationEnd(card(container)!);
    advance(1000);

    expect(JSON.stringify(getSurfaceZonesState())).toBe(stateBefore);
    expect(localStorage.getItem(ZONES_KEY)).toBe(persistedBefore);
    // The docked panel was never unmounted to make room for the preview.
    expect(mounts["info"]).toBe(dockedMounts);
  });

  test("the card slides away after a grace, and the slide removes it", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    fireEvent.pointerLeave(railIcon(container, "files"));

    advance(100);
    expect(card(container)!.dataset.railPeekPhase).toBe("in");

    advance(300);
    expect(card(container)!.dataset.railPeekPhase).toBe("out");

    fireEvent.animationEnd(card(container)!);
    advance(1000);
    expect(card(container)).toBeNull();
  });

  test("crossing the gap from the icon into the card keeps it open", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    fireEvent.pointerLeave(railIcon(container, "files"));
    advance(200);
    fireEvent.pointerEnter(card(container)!);
    advance(2000);
    expect(card(container)!.dataset.railPeekPhase).toBe("in");
  });

  test("a preview you can work in: clicks inside the card are not swallowed", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    const peek = card(container)!;
    fireEvent.pointerDown(peek);
    fireEvent.click(within(peek, "panel-files")!);
    advance(100);
    // An interaction inside the card keeps the preview (it is the reader's,
    // not a stray press), and no zone state changed.
    expect(card(container)).not.toBeNull();
    expect(activeSurfaceOfRightZone()).toBe("info");
  });

  test("Escape puts the card away at once", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    act(() => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(card(container)).toBeNull();
  });

  test("a press anywhere else puts the card away", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    fireEvent.pointerDown(container.querySelector("[data-center-host]")!);
    expect(card(container)).toBeNull();
  });

  test("a real zone change ends the preview, and the icon click is one", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    expect(card(container)).not.toBeNull();

    fireEvent.click(railIcon(container, "files"));
    advance(100);
    expect(card(container)).toBeNull();
    // The click did the real thing: the zone now shows that surface.
    expect(activeSurfaceOfRightZone()).toBe("files");
  });

  test("any other zone change ends the preview too", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    act(() => {
      closeZone("right");
    });
    expect(card(container)).toBeNull();
  });

  test("the icon whose preview is on screen shows it", () => {
    const { container } = renderShell();

    hover(container, "files");
    expect(railIcon(container, "files").className).not.toContain("--peeking");
    advance(400);
    expect(railIcon(container, "files").className).toContain(
      "ttyd-context-rail__item--peeking",
    );
    expect(railIcon(container, "files").dataset.railPeeking).toBe("files");
    // The preview is not a selection: the icon is not pressed.
    expect(railIcon(container, "files").getAttribute("aria-pressed")).toBe(
      "false",
    );
  });

  test("hovering a second icon previews that one instead", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    fireEvent.pointerLeave(railIcon(container, "files"));
    hover(container, "git");
    advance(200);
    // The first card is on its way out; the second has not been asked for yet.
    fireEvent.pointerLeave(card(container)!);
    advance(200);
    expect(card(container)!.dataset.railPeekSurface).toBe("git");
    advance(1000);
    expect(within(card(container)!, "panel-git")).toBeTruthy();
  });

  test("the setting off means a hover never previews", () => {
    localStorage.setItem(
      SIDEBAR_KEY,
      JSON.stringify({ ...loadActivePanels(), railPeek: false }),
    );
    const { container } = renderShell();

    hover(container, "files");
    advance(2000);
    expect(card(container)).toBeNull();
  });

  test("the close control puts the card away", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    expect(card(container)).toBeNull();
  });

  test("the card is out of the tab order and the tree while it slides out", () => {
    const { container } = renderShell();

    hover(container, "files");
    advance(400);
    fireEvent.pointerLeave(railIcon(container, "files"));
    advance(300);
    const leaving = card(container)!;
    expect(leaving.dataset.railPeekPhase).toBe("out");
    expect(leaving.hasAttribute("inert")).toBe(true);
  });
});

describe("useRailPeekController", () => {
  interface HarnessProps {
    enabled: boolean;
    canPeek: (id: string) => boolean;
  }

  function Harness({ enabled, canPeek }: HarnessProps) {
    const peek = useRailPeekController({ enabled, canPeek });
    return (
      <div>
        <span data-testid="phase">
          {peek.peek === null
            ? "none"
            : `${peek.peek.surfaceId}:${peek.peek.phase}`}
        </span>
        <button
          type="button"
          onPointerEnter={(event) => peek.onHoverPanel("a", event.pointerType)}
          onPointerLeave={peek.onLeavePanel}
        >
          a
        </button>
        <div
          data-testid="panel"
          onPointerEnter={peek.panelHandlers.onPointerEnter}
          onPointerLeave={peek.panelHandlers.onPointerLeave}
        />
      </div>
    );
  }

  const phase = () => screen.getByTestId("phase").textContent;

  test("nothing is asked for a surface the gate refuses", () => {
    render(<Harness enabled canPeek={() => false} />);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "a" }), {
      pointerType: "mouse",
    });
    advance(1000);
    expect(phase()).toBe("none");
  });

  test("the gate is consulted when the dwell lands, not before", () => {
    let allowed = true;
    const { rerender } = render(<Harness enabled canPeek={() => allowed} />);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "a" }), {
      pointerType: "mouse",
    });
    allowed = false;
    advance(1000);
    expect(phase()).toBe("none");
    rerender(<Harness enabled canPeek={() => allowed} />);
  });

  test("a disabled affordance never shows a card, and clearing it ends one", () => {
    const { rerender } = render(<Harness enabled canPeek={() => true} />);
    fireEvent.pointerEnter(screen.getByRole("button", { name: "a" }), {
      pointerType: "mouse",
    });
    advance(400);
    expect(phase()).toBe("a:in");

    rerender(<Harness enabled={false} canPeek={() => true} />);
    expect(phase()).toBe("none");
  });
});

function activeSurfaceOfRightZone(): string | null {
  const state = getSurfaceZonesState();
  const zone = state.zones.right;
  return zone.isOpen ? zone.activeSurface : null;
}

function within(element: Element | null, testId: string): HTMLElement | null {
  return element?.querySelector(
    `[data-testid="${testId}"]`,
  ) as HTMLElement | null;
}
