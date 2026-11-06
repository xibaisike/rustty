// ScrollableOverlay (change add-ui-kit task 4.7; overlay branch restored as
// the design.md Decision 3 follow-up): the container scrolls while the kit's
// OverlayScrollbar paints the chrome preset's thumb, and the fade branch is
// ScrollShadow.
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

import { ScrollableOverlay } from "../src/components/ScrollableOverlay";

const wrapper = (container: HTMLElement) => container.querySelector(".overlay-scrollbar-wrapper")!;
const target = (container: HTMLElement) => container.querySelector<HTMLElement>(".overlay-scrollbar-target")!;
const overlay = (container: HTMLElement) => container.querySelector<HTMLElement>(".overlay-scrollbar")!;

describe("ScrollableOverlay", () => {
  it("wraps a scrolling container and mounts the overlay scrollbar on it", () => {
    const { container } = render(<ScrollableOverlay>content</ScrollableOverlay>);

    expect(wrapper(container)).toBeTruthy();
    expect(target(container).tagName).toBe("DIV");
    expect(target(container).className).toContain("overflow-auto");
    expect(target(container)).toHaveTextContent("content");
    expect(overlay(container)).toBeTruthy();
    expect(overlay(container).getAttribute("aria-hidden")).toBe("true");
    expect(container.querySelectorAll(".overlay-scrollbar__thumb")).toHaveLength(2);
  });

  it("routes the scrollbar's own class onto the overlay root", () => {
    const { container } = render(
      <ScrollableOverlay scrollbarClassName="overlay-scrollbar--flush">x</ScrollableOverlay>,
    );

    expect(overlay(container).className).toContain("overlay-scrollbar--flush");
    expect(overlay(container).className).toContain("overlay-scrollbar");
  });

  it("renders whatever element `as` names, so a textarea can be the scroller", () => {
    const onChange = vi.fn();
    const { container } = render(
      <ScrollableOverlay as="textarea" disableHorizontal defaultValue="note" onChange={onChange} aria-label="Note" />,
    );
    const field = container.querySelector("textarea")!;

    expect(field).toBeInTheDocument();
    expect(field.className).toContain("overflow-y-auto");
    expect(field.className).toContain("overflow-x-hidden");
    expect(field).toHaveValue("note");
  });

  it("keeps scroll inside the container when asked", () => {
    const { container } = render(<ScrollableOverlay preventOverscroll>x</ScrollableOverlay>);

    expect(target(container).className).toContain("overscroll-none");
    expect(wrapper(container).className).toContain("overscroll-none");
  });

  it("switches between filling the parent and sizing to content", () => {
    const filled = render(<ScrollableOverlay>x</ScrollableOverlay>);
    expect(target(filled.container).className).toContain("flex-1 min-h-0 w-full");
    filled.unmount();

    const snug = render(<ScrollableOverlay fillContainer={false}>x</ScrollableOverlay>);
    expect(target(snug.container).className).toContain("flex-none w-full h-auto");
  });

  it("hands the outer class to the wrapper and the inner class to the scroller", () => {
    const { container } = render(
      <ScrollableOverlay outerClassName="h-64" className="p-1">
        x
      </ScrollableOverlay>,
    );

    expect(wrapper(container).className).toContain("h-64");
    expect(target(container).className).toContain("p-1");
  });

  it("routes the fade branch through ScrollShadow", () => {
    const { container } = render(
      <ScrollableOverlay useScrollShadow scrollShadowSize={24}>
        x
      </ScrollableOverlay>,
    );
    const scroller = target(container) as HTMLElement;

    expect(scroller).toHaveAttribute("data-scroll-shadow");
    expect(scroller.dataset.orientation).toBe("vertical");
    expect(scroller.style.getPropertyValue("--scroll-shadow-size")).toBe("24px");
  });

  it("passes the hidden-fade flags through to the shadow branch", () => {
    const { container } = render(
      <ScrollableOverlay useScrollShadow hideTopScrollShadow>
        x
      </ScrollableOverlay>,
    );

    // The fade is suppressed: the hook records "false" rather than "true".
    expect(target(container).dataset.topScroll).not.toBe("true");
  });
});
