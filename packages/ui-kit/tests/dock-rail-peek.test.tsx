// Dock rail peek preview (change extract-dock-layout-into-ui-kit): a floating
// card at a dock edge, sized from the caller's remembered size, dismissing via
// its close control, inert while exiting, with its own header slot.
import { fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  DockRailPeek,
  type DockRailPeekProps,
} from "../src/surfaces/dock/dock-rail-peek";

function renderPeek(props: Partial<DockRailPeekProps> = {}) {
  const overlayRef = createRef<HTMLElement>();
  const onDismiss = vi.fn();
  const onHeaderSlotMount = vi.fn();
  const view = render(
    <DockRailPeek
      zone="right"
      surfaceId="files"
      phase="in"
      animationMs={0}
      overlayRef={overlayRef}
      ariaLabel="Files preview"
      title="Files"
      rememberedSize={{ width: null, height: null }}
      onDismiss={onDismiss}
      onHeaderSlotMount={onHeaderSlotMount}
      onPointerEnter={() => {}}
      onPointerLeave={() => {}}
      onAnimationEnd={() => {}}
      {...props}
    >
      <div data-testid="peek-content">content</div>
    </DockRailPeek>,
  );
  return { ...view, overlayRef, onDismiss, onHeaderSlotMount };
}

const sizeOf = () =>
  screen.getByLabelText("Files preview").style.getPropertyValue("--ttyd-rail-peek-size");

describe("DockRailPeek", () => {
  it("renders at the remembered size", () => {
    renderPeek({ rememberedSize: { width: 480, height: null } });
    expect(sizeOf()).toBe("480px");
  });

  it("defaults to the zone width when no size is remembered", () => {
    renderPeek({ rememberedSize: { width: null, height: null } });
    expect(sizeOf()).toBe("360px");
  });

  it("clamps a remembered size to the zone minimum", () => {
    renderPeek({ rememberedSize: { width: 100, height: null } });
    expect(sizeOf()).toBe("320px");
  });

  it("dismisses via the close control", () => {
    const { onDismiss } = renderPeek();
    fireEvent.click(screen.getByRole("button", { name: "Close preview" }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it("is inert while it exits", () => {
    renderPeek({ phase: "out" });
    expect(screen.getByLabelText("Files preview").hasAttribute("inert")).toBe(true);
  });

  it("mounts the header slot node inside the card's header", () => {
    const { onHeaderSlotMount } = renderPeek();
    const slot = onHeaderSlotMount.mock.calls
      .map((call) => call[0] as HTMLElement | null)
      .find((element) => element != null);
    expect(slot).toBeDefined();
    expect(slot!.className).toContain("ttyd-zone__toolbar");
    expect(slot!.closest("header")).not.toBeNull();
    expect(slot!.closest("header")?.className).toContain("ttyd-zone__header");
  });
});