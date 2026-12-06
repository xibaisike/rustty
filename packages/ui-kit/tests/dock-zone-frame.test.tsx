// Dock zone frame (change extract-dock-layout-into-ui-kit): the controlled
// zone chrome. Resizing reports one settled size through `onResizeCommit`
// (clamped to the work-area ceiling; a release below the zone minimum closes
// the zone instead), a caller-given size is rendered exactly, expanding
// overlays the work area behind a spacer, and close keeps the card in the
// accessibility tree until its animation settles.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  DockZoneFrame,
  type DockZoneFrameProps,
} from "../src/surfaces/dock/dock-zone-frame";

const POINTER_ID = 1;

const asideOf = (container: HTMLElement) =>
  container.querySelector('[data-context-zone="right"]') as HTMLElement;

const sizeVarOf = (aside: HTMLElement) =>
  aside.style.getPropertyValue("--ttyd-zone-width");

/** A window-level pointer stream, like the browser tracking a live drag. */
function dispatchWindowPointer(type: string, clientX: number) {
  window.dispatchEvent(
    new PointerEvent(type, {
      clientX,
      pointerId: POINTER_ID,
      bubbles: true,
    }),
  );
}

/** Drag the right zone's handle from start to end and release. The pointerdown
 * flushes in its own act so the window drag listeners attach before the move. */
function dragResize(
  container: HTMLElement,
  startClientX: number,
  endClientX: number,
) {
  const handle = container.querySelector('[role="separator"]') as HTMLElement;
  act(() => {
    fireEvent.pointerDown(handle, {
      clientX: startClientX,
      pointerId: POINTER_ID,
    });
  });
  dispatchWindowPointer("pointermove", endClientX);
  act(() => {
    dispatchWindowPointer("pointerup", endClientX);
  });
}

function renderFrame(props: Partial<DockZoneFrameProps> = {}) {
  const onClose = vi.fn();
  const onToggleExpanded = vi.fn();
  const onResizeCommit = vi.fn();
  const view = render(
    <DockZoneFrame
      zone="right"
      open
      expanded={false}
      manualSize={null}
      otherSideReserved={0}
      ariaLabel="Info zone"
      title="Info"
      onClose={onClose}
      onToggleExpanded={onToggleExpanded}
      onResizeCommit={onResizeCommit}
      {...props}
    />,
  );
  return { ...view, onClose, onToggleExpanded, onResizeCommit };
}

describe("DockZoneFrame", () => {
  it("commits the size once on release, never during the drag", () => {
    const { container, onResizeCommit } = renderFrame();
    const handle = container.querySelector('[role="separator"]') as HTMLElement;
    expect(sizeVarOf(asideOf(container))).toBe("360px");

    act(() => {
      fireEvent.pointerDown(handle, { clientX: 400, pointerId: POINTER_ID });
    });
    // Right zone: growing clientX shrinks it toward its window edge. Several
    // move frames inside one follow interval never emit a commit.
    dispatchWindowPointer("pointermove", 430);
    dispatchWindowPointer("pointermove", 420);
    expect(onResizeCommit).not.toHaveBeenCalled();

    act(() => {
      dispatchWindowPointer("pointerup", 420);
    });
    // 360 - (400 - 420) = 340, above the 320px minimum.
    expect(onResizeCommit).toHaveBeenCalledTimes(1);
    expect(onResizeCommit).toHaveBeenCalledWith(340);
  });

  it("a drag released below the zone minimum closes the zone", () => {
    const { container, onClose, onResizeCommit } = renderFrame();
    // 360 - (800 - 400) = -40: the pointer asked for less than the minimum.
    dragResize(container, 400, 800);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onResizeCommit).not.toHaveBeenCalled();
  });

  it("a drag that dips below the minimum and returns commits without closing", () => {
    const { container, onClose, onResizeCommit } = renderFrame();
    const handle = container.querySelector('[role="separator"]') as HTMLElement;
    act(() => {
      fireEvent.pointerDown(handle, { clientX: 400, pointerId: POINTER_ID });
    });
    dispatchWindowPointer("pointermove", 800); // below the minimum…
    dispatchWindowPointer("pointermove", 420); // …and back above it
    act(() => {
      dispatchWindowPointer("pointerup", 420);
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(onResizeCommit).toHaveBeenCalledWith(340);
  });

  it("clamps a resize to the work-area ceiling", () => {
    const onResizeCommit = vi.fn();
    const { container } = render(
      <div data-workspace-row>
        <DockZoneFrame
          zone="right"
          open
          expanded={false}
          manualSize={null}
          otherSideReserved={0}
          ariaLabel="Info zone"
          title="Info"
          onClose={vi.fn()}
          onToggleExpanded={vi.fn()}
          onResizeCommit={onResizeCommit}
        />
      </div>,
    );
    const row = container.querySelector("[data-workspace-row]") as HTMLElement;
    // 1000px row: the zone may grow to 1000 - 400 = 600.
    Object.defineProperty(row, "clientWidth", {
      configurable: true,
      get: () => 1000,
    });

    // +200 from the 360px default = 560 (within the ceiling).
    dragResize(container, 200, 0);
    expect(onResizeCommit).toHaveBeenLastCalledWith(560);

    // A drag that would leave the dock less than its minimum clamps down.
    dragResize(container, 200, -1000);
    expect(onResizeCommit).toHaveBeenLastCalledWith(600);
  });

  it("renders the caller-chosen size exactly and changes it only by calling back", () => {
    const { container, rerender, onResizeCommit } = renderFrame({
      manualSize: 400,
    });
    const aside = asideOf(container);
    expect(sizeVarOf(aside)).toBe("400px");

    // Re-render with the same open view and size: exactly that size.
    rerender(
      <DockZoneFrame
        zone="right"
        open
        expanded={false}
        manualSize={400}
        otherSideReserved={0}
        ariaLabel="Info zone"
        title="Info"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onResizeCommit={onResizeCommit}
      />,
    );
    expect(sizeVarOf(aside)).toBe("400px");

    // A pointer drag reports the intent through the callback; the caller
    // keeps 400, so the frame stays at 400 rather than moving on its own.
    dragResize(container, 300, 100);
    expect(onResizeCommit).toHaveBeenCalled();
    rerender(
      <DockZoneFrame
        zone="right"
        open
        expanded={false}
        manualSize={400}
        otherSideReserved={0}
        ariaLabel="Info zone"
        title="Info"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onResizeCommit={onResizeCommit}
      />,
    );
    expect(sizeVarOf(aside)).toBe("400px");
  });

  it("expanding overlays the work area behind a spacer and returns on toggle", () => {
    const { container, onToggleExpanded } = renderFrame({ expanded: true });
    const aside = asideOf(container);
    const spacer = container.querySelector("[data-zone-spacer]");
    expect(spacer).not.toBeNull();
    // The seat is the zone's own, its margin against the work area included,
    // so the work area does not move when the overlay takes the zone's place.
    expect(spacer?.className).toContain("ttyd-zone__spacer--right");
    expect(aside.className).toContain("ttyd-zone--expanded");
    expect(aside.className).toContain("ttyd-zone--overlaid");
    expect(
      screen.getByRole("button", { name: "Collapse panel" }),
    ).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(screen.getByRole("button", { name: "Collapse panel" }));
    expect(onToggleExpanded).toHaveBeenCalled();
  });

  it("sizes the overlaid card from the zone rather than by its own transition", () => {
    const card = (container: HTMLElement) =>
      container.querySelector("[data-zone-card]") as HTMLElement;
    const { container, rerender } = renderFrame();
    // Docked, the card animates its own size along with the zone's.
    expect(card(container).style.transitionProperty).toBe("");

    rerender(
      <DockZoneFrame
        zone="right"
        open
        expanded
        manualSize={null}
        otherSideReserved={0}
        ariaLabel="Info zone"
        title="Info"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onResizeCommit={vi.fn()}
      />,
    );
    // Overlaid, the zone's animated size carries the card: a transition of
    // its own would leave the card trailing behind the zone it fills.
    expect(card(container).style.transitionProperty).toBe("opacity");
  });

  it("reports the expand toggle from the collapsed header", () => {
    const { onToggleExpanded } = renderFrame();
    fireEvent.click(screen.getByRole("button", { name: "Expand panel" }));
    expect(onToggleExpanded).toHaveBeenCalled();
  });

  it("keeps a closing frame in the a11y tree until the close animation settles", async () => {
    const { container, rerender } = renderFrame();
    const card = () =>
      container.querySelector("[data-zone-card]") as HTMLElement;
    expect(card().hasAttribute("inert")).toBe(false);

    rerender(
      <DockZoneFrame
        zone="right"
        open={false}
        expanded={false}
        manualSize={null}
        otherSideReserved={0}
        ariaLabel="Info zone"
        title="Info"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onResizeCommit={vi.fn()}
      />,
    );

    // Animating out: still shown, still in the tree.
    expect(card().className).toContain("ttyd-zone__card--closed");
    expect(card().hasAttribute("inert")).toBe(false);

    // After the layout animation settles the card leaves the tree.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 220));
    });
    expect(card().hasAttribute("inert")).toBe(true);
  });

  it("leads the header with the tab strip", () => {
    const { container } = renderFrame({
      tabs: <div data-testid="zone-tabs">tabs</div>,
    });
    const header = container.querySelector(".ttyd-zone__header") as HTMLElement;
    const tabs = container.querySelector(
      '[data-testid="zone-tabs"]',
    ) as HTMLElement;
    expect(header.firstElementChild).toBe(tabs);
    // A docked zone has no title block of its own: the strip is the header's
    // lead, and the window controls close the row.
    expect(header.querySelector(".ttyd-zone__title")).toBeNull();
    expect(header.lastElementChild?.className).toContain("ttyd-zone__actions");
  });

  it("offers the docked zone's window controls only when asked", () => {
    const onMinimize = vi.fn();
    const onFloat = vi.fn();
    const { container } = renderFrame({ onMinimize, onFloat });
    const labelsOf = () =>
      [...container.querySelectorAll(".ttyd-zone__actions button")].map(
        (button) => button.getAttribute("aria-label"),
      );
    expect(labelsOf()).toEqual([
      "Float panel",
      "Minimize panel",
      "Expand panel",
      "Close panel",
    ]);

    fireEvent.click(screen.getByRole("button", { name: "Float panel" }));
    expect(onFloat).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Minimize panel" }));
    expect(onMinimize).toHaveBeenCalledTimes(1);

    // Without the props there is nothing to float or minimize.
    const plain = renderFrame();
    expect(
      [...plain.container.querySelectorAll(".ttyd-zone__actions button")].map(
        (button) => button.getAttribute("aria-label"),
      ),
    ).toEqual(["Expand panel", "Close panel"]);
  });

  it("collapses a minimized zone while keeping its body mounted", () => {
    const { container, rerender } = renderFrame({
      children: <span data-testid="zone-body">live content</span>,
    });
    const card = () =>
      container.querySelector("[data-zone-card]") as HTMLElement;
    expect(container.querySelector('[data-testid="zone-body"]')).not.toBeNull();
    expect(container.querySelector('[role="separator"]')).not.toBeNull();

    rerender(
      <DockZoneFrame
        zone="right"
        open
        expanded={false}
        manualSize={null}
        otherSideReserved={0}
        ariaLabel="Info zone"
        title="Info"
        minimized
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onResizeCommit={vi.fn()}
      >
        <span data-testid="zone-body">live content</span>
      </DockZoneFrame>,
    );

    // The zone takes no seat and goes inert; its content stays mounted.
    expect(asideOf(container).style.width).toBe("0px");
    expect(card().className).toContain("ttyd-zone__card--closed");
    expect(card().hasAttribute("inert")).toBe(true);
    expect(container.querySelector('[data-testid="zone-body"]')).not.toBeNull();
    expect(container.querySelector('[role="separator"]')).toBeNull();

    rerender(
      <DockZoneFrame
        zone="right"
        open
        expanded={false}
        manualSize={null}
        otherSideReserved={0}
        ariaLabel="Info zone"
        title="Info"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onResizeCommit={vi.fn()}
      >
        <span data-testid="zone-body">live content</span>
      </DockZoneFrame>,
    );

    expect(asideOf(container).style.width).toBe(
      "min(var(--ttyd-zone-width), 100%)",
    );
    expect(card().className).not.toContain("ttyd-zone__card--closed");
    expect(card().hasAttribute("inert")).toBe(false);
    expect(container.querySelector('[role="separator"]')).not.toBeNull();
  });
});
