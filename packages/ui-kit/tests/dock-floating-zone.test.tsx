// Floating zone variant: a fixed-position card whose caller owns the rect,
// the maximized/minimized flags and the name. The frame owns the move gesture,
// the rename editor and the window controls; minimizing lists the zone in the
// floating bar instead.
import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  DockFloatingBar,
  type DockFloatingBarItem,
} from "../src/surfaces/dock/dock-floating-bar";
import {
  DockZoneFrame,
  type DockZoneFrameProps,
} from "../src/surfaces/dock/dock-zone-frame";

const POINTER_ID = 1;
const RECT = { x: 100, y: 80, width: 400, height: 300 };

const floatingAside = (container: HTMLElement) =>
  container.querySelector("[data-floating-zone]") as HTMLElement;

/** A window-level pointer stream, like the browser tracking a live drag. */
function dispatchWindowPointer(type: string, clientX: number, clientY: number) {
  window.dispatchEvent(
    new PointerEvent(type, {
      clientX,
      clientY,
      pointerId: POINTER_ID,
      bubbles: true,
    }),
  );
}

function renderFloating(props: Partial<DockZoneFrameProps> = {}) {
  const onClose = vi.fn();
  const onToggleExpanded = vi.fn();
  const onMinimize = vi.fn();
  const onRectCommit = vi.fn();
  const onRenameCommit = vi.fn();
  const view = render(
    <DockZoneFrame
      zone="right"
      variant="floating"
      open
      expanded={false}
      floatingRect={RECT}
      ariaLabel="Changes zone"
      name="Changes"
      title="Changes"
      onClose={onClose}
      onToggleExpanded={onToggleExpanded}
      onMinimize={onMinimize}
      onRectCommit={onRectCommit}
      onRenameCommit={onRenameCommit}
      {...props}
    />,
  );
  return {
    ...view,
    onClose,
    onToggleExpanded,
    onMinimize,
    onRectCommit,
    onRenameCommit,
  };
}

describe("DockZoneFrame floating variant", () => {
  it("renders fixed at the caller's rect", () => {
    const { container } = renderFloating();
    const aside = floatingAside(container);
    expect(aside.className).toContain("ttyd-zone--floating");
    expect(aside.style.left).toBe("100px");
    expect(aside.style.top).toBe("80px");
    expect(aside.style.width).toBe("400px");
    expect(aside.style.height).toBe("300px");
  });

  it("switches from the docked seat to the floating card", () => {
    const body = () => <span data-testid="zone-content">content</span>;
    const { container, rerender } = render(
      <DockZoneFrame
        zone="right"
        open
        expanded={false}
        ariaLabel="Changes zone"
        title="Changes"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
      >
        {body()}
      </DockZoneFrame>,
    );
    expect(container.querySelector("[data-floating-zone]")).toBeNull();
    expect(container.querySelector("[data-zone-spacer]")).toBeNull();

    rerender(
      <DockZoneFrame
        zone="right"
        variant="floating"
        open
        expanded={false}
        floatingRect={RECT}
        ariaLabel="Changes zone"
        name="Changes"
        title="Changes"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onRectCommit={vi.fn()}
        onRenameCommit={vi.fn()}
      >
        {body()}
      </DockZoneFrame>,
    );

    // The floating presentation is its own card: it takes the caller's rect,
    // is not a docked seat, and renders the body inside it.
    const aside = floatingAside(container);
    expect(aside).toHaveAttribute("data-floating-zone");
    expect(aside).not.toHaveAttribute("data-context-panel-open");
    expect(aside.style.left).toBe("100px");
    expect(aside.style.top).toBe("80px");
    expect(aside.style.width).toBe("400px");
    expect(aside.style.height).toBe("300px");
    expect(screen.getByTestId("zone-content")).toBeInTheDocument();
  });

  it("moves with the pointer and commits one moved rect on release", () => {
    const { container, onRectCommit } = renderFloating();
    const aside = floatingAside(container);
    const header = container.querySelector(".ttyd-zone__header") as HTMLElement;

    act(() => {
      fireEvent.pointerDown(header, {
        clientX: 200,
        clientY: 120,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 250, 160);
    });
    // The card tracks the pointer; the caller hears nothing until release.
    expect(aside.style.left).toBe("150px");
    expect(aside.style.top).toBe("120px");
    expect(onRectCommit).not.toHaveBeenCalled();

    act(() => {
      dispatchWindowPointer("pointerup", 250, 160);
    });
    expect(onRectCommit).toHaveBeenCalledTimes(1);
    expect(onRectCommit).toHaveBeenCalledWith({
      x: 150,
      y: 120,
      width: 400,
      height: 300,
    });
  });

  it("does not commit a drag that ends where it began", () => {
    const { container, onRectCommit } = renderFloating();
    const header = container.querySelector(".ttyd-zone__header") as HTMLElement;

    act(() => {
      fireEvent.pointerDown(header, {
        clientX: 200,
        clientY: 120,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointerup", 200, 120);
    });
    expect(onRectCommit).not.toHaveBeenCalled();
  });

  it("drags from the empty header toolbar slot", () => {
    const { container, onRectCommit } = renderFloating();
    const toolbar = container.querySelector(
      ".ttyd-zone__toolbar",
    ) as HTMLElement;

    act(() => {
      fireEvent.pointerDown(toolbar, {
        clientX: 300,
        clientY: 100,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 340, 130);
    });
    act(() => {
      dispatchWindowPointer("pointerup", 340, 130);
    });

    expect(onRectCommit).toHaveBeenCalledWith({
      x: 140,
      y: 110,
      width: 400,
      height: 300,
    });
  });

  it("keeps header controls out of the move gesture", () => {
    const { container, onRectCommit } = renderFloating();
    const close = screen.getByRole("button", { name: "Close panel" });

    act(() => {
      fireEvent.pointerDown(close, {
        clientX: 300,
        clientY: 100,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 500, 300);
    });
    act(() => {
      dispatchWindowPointer("pointerup", 500, 300);
    });

    expect(onRectCommit).not.toHaveBeenCalled();
    expect(floatingAside(container).style.left).toBe("100px");
  });

  /* ── Resize ─────────────────────────────────────────────────────────────── */

  const resizeHandle = (container: HTMLElement, direction: string) =>
    container.querySelector(
      `[data-resize-handle="${direction}"]`,
    ) as HTMLElement;

  it("renders eight grips around the card", () => {
    const { container } = renderFloating();
    expect(container.querySelectorAll("[data-resize-handle]")).toHaveLength(8);
  });

  it("resizes from the bottom-right and commits once on release", () => {
    const { container, onRectCommit } = renderFloating();
    const handle = resizeHandle(container, "se");

    act(() => {
      fireEvent.pointerDown(handle, {
        clientX: 500,
        clientY: 380,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 560, 440);
    });

    const aside = floatingAside(container);
    expect(aside.style.width).toBe("460px");
    expect(aside.style.height).toBe("360px");
    expect(onRectCommit).not.toHaveBeenCalled();

    act(() => {
      dispatchWindowPointer("pointerup", 560, 440);
    });
    expect(onRectCommit).toHaveBeenCalledTimes(1);
    expect(onRectCommit).toHaveBeenCalledWith({
      x: 100,
      y: 80,
      width: 460,
      height: 360,
    });
  });

  it("resizes from the top-left, keeping the opposite edges fixed", () => {
    const { container, onRectCommit } = renderFloating();
    const handle = resizeHandle(container, "nw");

    act(() => {
      fireEvent.pointerDown(handle, {
        clientX: 100,
        clientY: 80,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 40, 20);
    });
    act(() => {
      dispatchWindowPointer("pointerup", 40, 20);
    });

    expect(onRectCommit).toHaveBeenCalledWith({
      x: 40,
      y: 20,
      width: 460,
      height: 360,
    });
  });

  it("keeps the docked minimum size while resizing", () => {
    const { container, onRectCommit } = renderFloating();
    const handle = resizeHandle(container, "se");

    act(() => {
      fireEvent.pointerDown(handle, {
        clientX: 500,
        clientY: 380,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 200, 100);
    });
    act(() => {
      dispatchWindowPointer("pointerup", 200, 100);
    });

    expect(onRectCommit).toHaveBeenCalledWith({
      x: 100,
      y: 80,
      width: 320,
      height: 160,
    });
  });

  it("never resizes past the viewport edge", () => {
    const { container, onRectCommit } = renderFloating();
    const handle = resizeHandle(container, "se");

    act(() => {
      fireEvent.pointerDown(handle, {
        clientX: 500,
        clientY: 380,
        pointerId: POINTER_ID,
      });
    });
    act(() => {
      dispatchWindowPointer("pointermove", 2000, 2000);
    });
    act(() => {
      dispatchWindowPointer("pointerup", 2000, 2000);
    });

    // jsdom's viewport is 1024x768.
    expect(onRectCommit).toHaveBeenCalledWith({
      x: 100,
      y: 80,
      width: 924,
      height: 688,
    });
  });

  it("offers no grips maximized or without a rect callback", () => {
    const maximized = renderFloating({ expanded: true });
    expect(
      maximized.container.querySelector("[data-resize-handle]"),
    ).toBeNull();
    maximized.unmount();

    const uncontrolled = renderFloating({ onRectCommit: undefined });
    expect(
      uncontrolled.container.querySelector("[data-resize-handle]"),
    ).toBeNull();
  });

  it("maximizes to the viewport and toggles through the caller", () => {
    const { container, onToggleExpanded } = renderFloating({ expanded: true });
    const aside = floatingAside(container);
    expect(aside.className).toContain("ttyd-zone--floating-maximized");
    // The maximized card is placed by `inset`; inline geometry is dropped.
    expect(aside.style.left).toBe("");
    expect(aside.style.width).toBe("");

    const restore = screen.getByRole("button", { name: "Restore panel" });
    expect(restore).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(restore);
    expect(onToggleExpanded).toHaveBeenCalled();
  });

  it("minimizes without unmounting the content", () => {
    const { container, rerender } = renderFloating({
      children: <span data-testid="zone-content">content</span>,
    });
    fireEvent.click(screen.getByRole("button", { name: "Minimize panel" }));

    rerender(
      <DockZoneFrame
        zone="right"
        variant="floating"
        open
        expanded={false}
        minimized
        floatingRect={RECT}
        ariaLabel="Changes zone"
        name="Changes"
        title="Changes"
        onClose={vi.fn()}
        onToggleExpanded={vi.fn()}
        onMinimize={vi.fn()}
        onRectCommit={vi.fn()}
        onRenameCommit={vi.fn()}
      >
        <span data-testid="zone-content">content</span>
      </DockZoneFrame>,
    );

    const aside = floatingAside(container);
    expect(aside.className).toContain("ttyd-zone--floating-minimized");
    expect(aside).toHaveAttribute("inert");
    expect(aside).toHaveAttribute("aria-hidden", "true");
    // The body stays mounted so a terminal or editor keeps its state.
    expect(screen.getByTestId("zone-content")).toBeInTheDocument();
  });

  it("calls onMinimize and onClose from the header", () => {
    const { onMinimize, onClose } = renderFloating();
    fireEvent.click(screen.getByRole("button", { name: "Minimize panel" }));
    expect(onMinimize).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close panel" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("offers the embed-in-center action when the caller wires it", () => {
    const onEmbedToCenter = vi.fn();
    renderFloating({ onEmbedToCenter });
    fireEvent.click(screen.getByRole("button", { name: "Embed in center" }));
    expect(onEmbedToCenter).toHaveBeenCalledTimes(1);
  });

  it("offers no embed action without its callback", () => {
    renderFloating();
    expect(
      screen.queryByRole("button", { name: "Embed in center" }),
    ).toBeNull();
  });

  it("keeps the window controls in one order", () => {
    const { container } = renderFloating({ onEmbedToCenter: vi.fn() });
    const labels = [
      ...container.querySelectorAll(".ttyd-zone__actions button"),
    ].map((button) => button.getAttribute("aria-label"));
    expect(labels).toEqual([
      "Embed in center",
      "Minimize panel",
      "Maximize panel",
      "Close panel",
    ]);
    // The rename trigger lives in the title block, not the action cluster.
    expect(
      container.querySelector(".ttyd-zone__title .ttyd-zone__rename"),
    ).not.toBeNull();
  });

  it("renames in place and commits a trimmed value on Enter", () => {
    const { onRenameCommit } = renderFloating();

    fireEvent.click(screen.getByRole("button", { name: "Rename panel" }));
    const input = screen.getByRole("textbox", {
      name: "Rename panel",
    }) as HTMLInputElement;
    expect(input.value).toBe("Changes");

    fireEvent.change(input, { target: { value: "  Files  " } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRenameCommit).toHaveBeenCalledWith("Files");
  });

  it("opens the rename editor from the header action", () => {
    renderFloating();
    fireEvent.click(screen.getByRole("button", { name: "Rename panel" }));
    expect(
      screen.getByRole("textbox", { name: "Rename panel" }),
    ).toBeInTheDocument();
  });

  it("cancels a rename on Escape without closing the zone", () => {
    const { onClose, onRenameCommit } = renderFloating();

    fireEvent.click(screen.getByRole("button", { name: "Rename panel" }));
    const input = screen.getByRole("textbox", { name: "Rename panel" });
    fireEvent.change(input, { target: { value: "Discarded" } });
    fireEvent.keyDown(input, { key: "Escape" });

    expect(onRenameCommit).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox", { name: "Rename panel" })).toBeNull();
  });

  it("closes on Escape when not renaming", () => {
    const { container, onClose } = renderFloating();
    fireEvent.keyDown(floatingAside(container), { key: "Escape" });
    expect(onClose).toHaveBeenCalled();
  });

  it("lifts the pressed floating card above its peers", () => {
    render(
      <>
        <DockZoneFrame
          zone="bottom"
          variant="floating"
          open
          expanded={false}
          floatingRect={{ x: 40, y: 40, width: 360, height: 260 }}
          ariaLabel="First floating zone"
          name="First"
          title="First"
          onClose={vi.fn()}
          onToggleExpanded={vi.fn()}
          onRectCommit={vi.fn()}
          onRenameCommit={vi.fn()}
        />
        <DockZoneFrame
          zone="right"
          variant="floating"
          open
          expanded={false}
          floatingRect={{ x: 120, y: 100, width: 360, height: 260 }}
          ariaLabel="Second floating zone"
          name="Second"
          title="Second"
          onClose={vi.fn()}
          onToggleExpanded={vi.fn()}
          onRectCommit={vi.fn()}
          onRenameCommit={vi.fn()}
        />
      </>,
    );
    const first = screen.getByRole("complementary", {
      name: "First floating zone",
    });
    const second = screen.getByRole("complementary", {
      name: "Second floating zone",
    });

    fireEvent.pointerDown(first);
    expect(Number(first.style.zIndex)).toBeGreaterThan(50);
    expect(Number(first.style.zIndex)).toBeGreaterThan(
      Number(second.style.zIndex || 0),
    );

    fireEvent.pointerDown(second);
    expect(Number(second.style.zIndex)).toBeGreaterThan(
      Number(first.style.zIndex),
    );

    act(() => first.focus());
    expect(Number(first.style.zIndex)).toBeGreaterThan(
      Number(second.style.zIndex),
    );
  });
});

describe("DockFloatingBar", () => {
  const ITEMS: DockFloatingBarItem[] = [
    { key: "changes", label: "Changes" },
    { key: "terminal", label: "Terminal" },
  ];

  it("lists one pill per minimized zone and restores on click", () => {
    const onRestore = vi.fn();
    const { container } = render(
      <DockFloatingBar items={ITEMS} onRestore={onRestore} />,
    );
    expect(container.querySelectorAll("[data-floating-pill]")).toHaveLength(2);

    fireEvent.click(
      screen.getByRole("button", { name: "Restore panel: Terminal" }),
    );
    expect(onRestore).toHaveBeenCalledWith("terminal");
  });

  it("names a docked zone's pill after its origin zone", () => {
    const onRestore = vi.fn();
    render(
      <DockFloatingBar
        items={[{ key: "bottom", zone: "bottom" }]}
        onRestore={onRestore}
      />,
    );
    const pill = screen.getByRole("button", { name: "Restore panel: Bottom" });
    expect(pill).toHaveTextContent("Bottom");
    expect(pill).toHaveAttribute("data-floating-pill-zone", "bottom");

    fireEvent.click(pill);
    expect(onRestore).toHaveBeenCalledWith("bottom");
  });

  it("keeps a caller-provided label over the zone name", () => {
    render(
      <DockFloatingBar
        items={[{ key: "right", zone: "right", label: "Changes" }]}
        onRestore={vi.fn()}
      />,
    );
    expect(
      screen.getByRole("button", { name: "Restore panel: Changes" }),
    ).toBeInTheDocument();
  });

  it("renders nothing without minimized zones", () => {
    const { container } = render(
      <DockFloatingBar items={[]} onRestore={vi.fn()} />,
    );
    expect(container.querySelector("[data-floating-bar]")).toBeNull();
  });
});
