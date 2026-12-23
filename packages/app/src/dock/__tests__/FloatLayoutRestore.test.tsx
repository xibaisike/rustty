import {
  act,
  cleanup,
  fireEvent,
  render,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockShell } from "../components/shell/DockShell";
import {
  registerPaneContent,
  resetPaneContentForTests,
} from "../components/surface/SurfacePanes";
import {
  activateSurface,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
  type SidebarPanelDef,
} from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";
import { resetZoneHostsForTests } from "../zone/zoneHosts";

/**
 * Reload restores the dock's floating presentation: the float zone card's
 * rect and minimized flag, a zone's popped-out card, and a
 * popped-out panel's own card — beside the docked layout the zone store
 * already persists.
 */

const makePanel = (
  id: string,
  defaultZone?: "right" | "bottom",
): SidebarPanelDef => ({
  id,
  icon: null,
  label: id,
  content: () => <div data-testid={`panel-${id}`} />,
  position: "right",
  defaultZone,
});

const registerWorld = () => {
  registerSidebarPanel(makePanel("info"));
  registerSidebarPanel(makePanel("bottomy", "bottom"));
  registerPaneContent(EDITOR_SURFACE_ID, (id) => (
    <span data-testid="editor-instance">{id}</span>
  ));
};

const floatingCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-floating-zone]`,
  );

const dockedCardOf = (zone: string) =>
  document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-context-panel-open="true"]`,
  );

const pillOf = (key: string) =>
  document.querySelector<HTMLElement>(`[data-floating-pill="${key}"]`);

async function waitForFloatingCard(zone: string): Promise<HTMLElement> {
  return waitFor(() => {
    const card = floatingCardOf(zone);
    if (!card) throw new Error(`floating ${zone} card missing`);
    return card;
  });
}

/** Drag a floating card's title bar by (dx, dy) and release. */
function dragCard(card: HTMLElement, dx: number, dy: number): void {
  const header = card.querySelector(".ttyd-zone__header") as HTMLElement;
  fireEvent.pointerDown(header, {
    button: 0,
    pointerId: 1,
    clientX: 200,
    clientY: 200,
  });
  const ctor =
    (window as unknown as { PointerEvent?: typeof MouseEvent }).PointerEvent ??
    MouseEvent;
  window.dispatchEvent(
    new ctor("pointermove", {
      pointerId: 1,
      clientX: 200 + dx,
      clientY: 200 + dy,
      bubbles: true,
    } as MouseEventInit),
  );
  window.dispatchEvent(
    new ctor("pointerup", {
      pointerId: 1,
      clientX: 200 + dx,
      clientY: 200 + dy,
      bubbles: true,
    } as MouseEventInit),
  );
}

/** A page reload: fresh registry and stores, hydrating from localStorage. */
function reload() {
  cleanup();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSidebarRegistry();
  registerWorld();
  return render(<DockShell />);
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  resetZoneHostsForTests();
  resetPaneContentForTests();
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
  registerWorld();
});

afterEach(() => {
  cleanup();
  resetZoneHostsForTests();
  resetPaneContentForTests();
  resetSurfaceZonesStoreForTests();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("reload restores the floating layout", () => {
  test("the float zone card reopens at its dragged rect", async () => {
    render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "float" });
    });
    const card = await waitForFloatingCard("float");

    dragCard(card, 40, 30);
    await waitFor(() => expect(card.style.left).not.toBe(""));
    const left = card.style.left;
    const top = card.style.top;

    reload();
    const restored = await waitForFloatingCard("float");
    expect(restored.style.left).toBe(left);
    expect(restored.style.top).toBe(top);
    expect(restored.querySelector('[data-pane-id="a.ts"]')).not.toBeNull();
  });

  test("a minimized float zone card stays minimized, its pill brings it back", async () => {
    render(<DockShell />);
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "a.ts", { home: "float" });
    });
    const card = await waitForFloatingCard("float");
    fireEvent.click(
      within(card).getByRole("button", { name: "Minimize panel" }),
    );
    await waitFor(() =>
      expect(card.getAttribute("data-floating-minimized")).toBe("true"),
    );

    reload();
    const restored = await waitForFloatingCard("float");
    expect(restored.getAttribute("data-floating-minimized")).toBe("true");
    const pill = await waitFor(() => {
      const found = pillOf("float");
      if (!found) throw new Error("float pill missing");
      return found;
    });
    fireEvent.click(pill);
    await waitFor(() =>
      expect(restored.hasAttribute("data-floating-minimized")).toBe(false),
    );
  });

  test("the bottom zone reloads docked on its surface", async () => {
    render(<DockShell />);
    act(() => activateSurface("bottomy"));
    await waitFor(() => expect(dockedCardOf("bottom")).not.toBeNull());

    reload();
    await waitFor(() => expect(dockedCardOf("bottom")).not.toBeNull());
    expect(
      document.querySelector('[data-testid="panel-bottomy"]'),
    ).not.toBeNull();
  });

  test("a bottom zone pop-out reloads as a floating card", async () => {
    render(<DockShell />);
    act(() => activateSurface("bottomy"));
    await waitFor(() => expect(dockedCardOf("bottom")).not.toBeNull());
    fireEvent.click(
      within(dockedCardOf("bottom") as HTMLElement).getByRole("button", {
        name: "Float panel",
      }),
    );
    await waitForFloatingCard("bottom");

    reload();
    const restored = await waitForFloatingCard("bottom");
    expect(restored.textContent).toContain("bottomy");
    expect(
      document.querySelector('[data-testid="panel-bottomy"]'),
    ).not.toBeNull();
    expect(pillOf("surface:bottomy")).not.toBeNull();
  });

  test("a popped-out panel reloads minimized at its dragged rect", async () => {
    render(<DockShell />);
    // The seeded layout opens the right zone on "info"; pop it out.
    await waitFor(() => expect(dockedCardOf("right")).not.toBeNull());
    fireEvent.click(
      within(dockedCardOf("right") as HTMLElement).getByRole("button", {
        name: "Float panel",
      }),
    );
    const card = await waitForFloatingCard("right");

    dragCard(card, -60, 50);
    await waitFor(() => expect(card.style.left).not.toBe(""));
    const left = card.style.left;
    const top = card.style.top;
    fireEvent.click(
      within(card).getByRole("button", { name: "Minimize panel" }),
    );
    await waitFor(() =>
      expect(card.getAttribute("data-floating-minimized")).toBe("true"),
    );

    reload();
    const restored = await waitForFloatingCard("right");
    expect(restored.getAttribute("data-floating-minimized")).toBe("true");
    expect(restored.style.left).toBe(left);
    expect(restored.style.top).toBe(top);
    expect(pillOf("surface:info")).not.toBeNull();
  });

  test("docking a popped-out panel back survives the reload", async () => {
    render(<DockShell />);
    await waitFor(() => expect(dockedCardOf("right")).not.toBeNull());
    fireEvent.click(
      within(dockedCardOf("right") as HTMLElement).getByRole("button", {
        name: "Float panel",
      }),
    );
    await waitForFloatingCard("right");
    fireEvent.click(pillOf("surface:info") as HTMLElement);
    await waitFor(() => expect(floatingCardOf("right")).toBeNull());

    reload();
    await waitFor(() => expect(dockedCardOf("right")).not.toBeNull());
    expect(floatingCardOf("right")).toBeNull();
  });
});
