// Dock sidebar peek (change extract-dock-layout-into-ui-kit): hovering the
// sidebar's toggle floats the collapsed sidebar over the work area, slides it
// back after a grace, holds open while the reader is busy, and dismisses on
// Escape or an outside press.
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DockSidebar } from "../src/surfaces/dock/dock-sidebar";
import { useDockSidebarPeek } from "../src/surfaces/dock/dock-sidebar-peek";

/** The shell's wiring: the peek controller drives the collapsed sidebar. */
function Harness({ open }: { open: boolean }) {
  const peek = useDockSidebarPeek({
    enabled: !open,
    layoutAnimationMs: 120,
  });
  return (
    <div id="root">
      <button
        data-testid="peek-trigger"
        onPointerEnter={peek.triggerHandlers.onPointerEnter}
        onPointerLeave={peek.triggerHandlers.onPointerLeave}
      />
      <DockSidebar open={open} width={300} onWidthChange={() => {}} peek={peek}>
        <div data-testid="sessions">
          <input aria-label="Session name" />
        </div>
      </DockSidebar>
    </div>
  );
}

const aside = (container: HTMLElement) =>
  container.querySelector("[data-session-sidebar] aside") as HTMLElement;
const column = (container: HTMLElement) =>
  container.querySelector("[data-session-sidebar]") as HTMLElement;

function hoverTrigger(container: HTMLElement, pointerType = "mouse") {
  fireEvent.pointerEnter(
    container.querySelector("[data-testid='peek-trigger']")!,
    { pointerType },
  );
}

function pointerMove(clientX: number, clientY: number, pointerType = "mouse") {
  fireEvent.pointerMove(document, {
    clientX,
    clientY,
    pointerType,
    buttons: 0,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("collapsed-sidebar peek", () => {
  test("hovering the sidebar toggle slides it out over the work area", () => {
    const { container } = render(<Harness open={false} />);

    act(() => hoverTrigger(container));
    expect(aside(container).dataset.sidebarPeek).toBe("in");
    expect(column(container).style.width).toBe("0px");
    expect(aside(container).hasAttribute("inert")).toBe(false);
  });

  test("leaving hides it after the grace; the slide-back ends on animationend", () => {
    const { container } = render(<Harness open={false} />);
    act(() => hoverTrigger(container));
    expect(aside(container).dataset.sidebarPeek).toBe("in");

    fireEvent.pointerLeave(aside(container));
    act(() => vi.advanceTimersByTime(299));
    expect(aside(container).dataset.sidebarPeek).toBe("in");
    act(() => vi.advanceTimersByTime(1));
    expect(aside(container).dataset.sidebarPeek).toBe("out");

    fireEvent.animationEnd(aside(container));
    expect(aside(container).dataset.sidebarPeek).toBeUndefined();
  });

  test("a field focused inside holds the peek open across the leave timer", () => {
    const { container } = render(<Harness open={false} />);
    act(() => hoverTrigger(container));

    const input = container.querySelector("input") as HTMLInputElement;
    input.focus();

    fireEvent.pointerLeave(aside(container));
    act(() => vi.advanceTimersByTime(1000));
    expect(aside(container).dataset.sidebarPeek).toBe("in");

    input.blur();
    fireEvent.pointerLeave(aside(container));
    act(() => vi.advanceTimersByTime(400));
    expect(aside(container).dataset.sidebarPeek).toBe("out");
  });

  test("Escape and an outside click dismiss at once", () => {
    const { container } = render(<Harness open={false} />);
    act(() => hoverTrigger(container));

    act(() => {
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(aside(container).dataset.sidebarPeek).toBe("out");
    fireEvent.animationEnd(aside(container));

    act(() => hoverTrigger(container));
    expect(aside(container).dataset.sidebarPeek).toBe("in");

    act(() => {
      fireEvent.pointerDown(column(container));
    });
    expect(aside(container).dataset.sidebarPeek).toBe("out");
  });

  test("only a mouse hovering the toggle can peek", () => {
    const { container } = render(<Harness open={false} />);

    act(() => hoverTrigger(container, "touch"));
    expect(aside(container).dataset.sidebarPeek).toBeUndefined();

    act(() => pointerMove(5, 300, "touch"));
    act(() => vi.advanceTimersByTime(500));
    expect(aside(container).dataset.sidebarPeek).toBeUndefined();

    act(() => pointerMove(100, 300));
    act(() => vi.advanceTimersByTime(500));
    expect(aside(container).dataset.sidebarPeek).toBeUndefined();

    act(() => pointerMove(5, 10));
    act(() => vi.advanceTimersByTime(500));
    expect(aside(container).dataset.sidebarPeek).toBeUndefined();
  });

  test("an open sidebar never peeks", () => {
    const { container } = render(<Harness open />);
    act(() => hoverTrigger(container));
    act(() => pointerMove(5, 300));
    act(() => vi.advanceTimersByTime(500));
    expect(aside(container).dataset.sidebarPeek).toBeUndefined();
    expect(column(container).dataset.sessionSidebarOpen).toBe("true");
  });
});