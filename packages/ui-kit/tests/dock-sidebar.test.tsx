// DockSidebar (change extract-dock-layout-into-ui-kit): the shell's left
// column, controlled — open/collapse at a persisted width, resize-drag with
// clamped commit, content kept mounted through inert + content-visibility,
// and the collapsed-sidebar peek rendered from the peek result.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  clampDockSidebarWidth,
  DockSidebar,
  DOCK_SIDEBAR_DEFAULT_WIDTH,
  DOCK_SIDEBAR_MAX_WIDTH,
  DOCK_SIDEBAR_MIN_WIDTH,
} from "../src/surfaces/dock/dock-sidebar";
import { LAYOUT_ANIMATION_MS } from "../src/lib/layout-animation";

function stubMatchMedia(reducedMotion = false) {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes("prefers-reduced-motion") ? reducedMotion : false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
}

beforeEach(() => stubMatchMedia());
afterEach(() => cleanup());

const column = (container: HTMLElement) =>
  container.querySelector("[data-session-sidebar]") as HTMLElement;
const aside = (container: HTMLElement) =>
  container.querySelector("[data-session-sidebar] aside") as HTMLElement;

const Panel = () => (
  <div data-testid="sessions">
    <input aria-label="Session name" defaultValue="typed" />
  </div>
);

describe("DockSidebar", () => {
  test("an open sidebar renders its content at the persisted width", () => {
    const { container } = render(
      <DockSidebar open width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    expect(column(container).dataset.sessionSidebarOpen).toBe("true");
    expect(column(container).style.width).toBe("300px");
    expect(container.querySelector('[data-testid="sessions"]')).not.toBeNull();
    expect(aside(container).hasAttribute("inert")).toBe(false);
  });

  test("a collapsed sidebar takes no width but keeps its content mounted", () => {
    const { container } = render(
      <DockSidebar open={false} width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    expect(column(container).dataset.sessionSidebarOpen).toBe("false");
    expect(column(container).style.width).toBe("0px");
    expect(container.querySelector('[data-testid="sessions"]')).not.toBeNull();
    expect(aside(container).hasAttribute("inert")).toBe(true);
    expect(aside(container).getAttribute("style")).toContain(
      "content-visibility",
    );
  });

  test("a collapse cycle keeps the same content node — no rebuild", () => {
    const { container, rerender } = render(
      <DockSidebar open width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    const input = container.querySelector("input") as HTMLInputElement;
    input.value = "typed";

    rerender(
      <DockSidebar open={false} width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    rerender(
      <DockSidebar open width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );

    expect(container.querySelector("input")).toBe(input);
    expect((container.querySelector("input") as HTMLInputElement).value).toBe(
      "typed",
    );
    expect(aside(container).hasAttribute("inert")).toBe(false);
  });

  test("a resize drag follows the pointer and commits a clamped width", () => {
    const onWidthChange = vi.fn();
    const { container } = render(
      <DockSidebar open width={300} onWidthChange={onWidthChange}>
        <Panel />
      </DockSidebar>,
    );
    const handle = container.querySelector(
      ".ttyd-session-sidebar__resize-handle",
    ) as HTMLElement;
    expect(handle).not.toBeNull();

    fireEvent.pointerDown(handle, { pointerId: 1, clientX: 300 });
    fireEvent.pointerMove(handle, { pointerId: 1, clientX: 340 });
    fireEvent.pointerUp(handle, { pointerId: 1, clientX: 340 });
    expect(onWidthChange).toHaveBeenCalledWith(340);

    fireEvent.pointerDown(handle, { pointerId: 2, clientX: 300 });
    fireEvent.pointerMove(handle, { pointerId: 2, clientX: 10 });
    fireEvent.pointerUp(handle, { pointerId: 2, clientX: 10 });
    expect(onWidthChange).toHaveBeenLastCalledWith(DOCK_SIDEBAR_MIN_WIDTH);

    fireEvent.pointerDown(handle, { pointerId: 3, clientX: 300 });
    fireEvent.pointerMove(handle, { pointerId: 3, clientX: 1300 });
    fireEvent.pointerUp(handle, { pointerId: 3, clientX: 1300 });
    expect(onWidthChange).toHaveBeenLastCalledWith(DOCK_SIDEBAR_MAX_WIDTH);
  });

  test("the resize handle is not offered while collapsed", () => {
    const { container } = render(
      <DockSidebar open={false} width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    expect(
      container.querySelector(".ttyd-session-sidebar__resize-handle"),
    ).toBeNull();
  });

  test("a junk width resolves to the default; the clamp bounds are the chrome's", () => {
    expect(clampDockSidebarWidth(0)).toBe(DOCK_SIDEBAR_MIN_WIDTH);
    const { container } = render(
      <DockSidebar open width={0} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    expect(column(container).style.width).toBe(`${DOCK_SIDEBAR_DEFAULT_WIDTH}px`);
  });

  test("reduced motion drops the transition to zero", () => {
    stubMatchMedia(true);
    const { container } = render(
      <DockSidebar open width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    expect(column(container).style.transitionDuration).toBe("0ms");
    expect(aside(container).style.transitionDuration).toBe("0ms");
  });

  test("the reserved strip precedes the scroll region in the sidebar column", () => {
    const { container } = render(
      <DockSidebar open width={300} onWidthChange={() => {}}>
        <Panel />
      </DockSidebar>,
    );
    const strip = container.querySelector(
      ".ttyd-session-sidebar__topbar",
    ) as Element;
    const scroll = container.querySelector(
      ".ttyd-session-sidebar__scroll",
    ) as Element;
    expect(
      strip.compareDocumentPosition(scroll) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  test("toggling begins a layout animation the shell can settle against", () => {
    vi.useFakeTimers();
    try {
      const { container, rerender } = render(
        <DockSidebar open width={300} onWidthChange={() => {}}>
          <Panel />
        </DockSidebar>,
      );
      rerender(
        <DockSidebar open={false} width={300} onWidthChange={() => {}}>
          <Panel />
        </DockSidebar>,
      );
      expect(
        document.documentElement.hasAttribute("data-panel-animating"),
      ).toBe(true);
      act(() => {
        vi.advanceTimersByTime(LAYOUT_ANIMATION_MS + 50);
      });
      expect(
        document.documentElement.hasAttribute("data-panel-animating"),
      ).toBe(false);
      expect(aside(container).getAttribute("style")).toContain(
        "content-visibility",
      );
    } finally {
      vi.useRealTimers();
    }
  });
});