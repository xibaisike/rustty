// ScrollShadow + useScrollShadow (change add-ui-kit task 4.10). jsdom reports
// no layout, so scroll metrics are defined per element and a scroll event
// drives the hook exactly as a real scroll would.
import { fireEvent, render } from "@testing-library/react";
import React from "react";
import { describe, expect, it, vi } from "vitest";

import { ScrollShadow } from "../src/components/ScrollShadow";
import { useScrollShadow, type ScrollShadowVisibility } from "../src/components/useScrollShadow";

type Metrics = Partial<{
  scrollTop: number;
  scrollLeft: number;
  scrollHeight: number;
  scrollWidth: number;
  clientHeight: number;
  clientWidth: number;
}>;

function setMetrics(el: HTMLElement, metrics: Metrics) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(el, key, { value, configurable: true, writable: true });
  }
}

function vertical(metrics: Metrics = {}, props: Record<string, unknown> = {}) {
  const view = render(
    <ScrollShadow data-testid="scroller" {...props}>
      <div />
    </ScrollShadow>,
  );
  const el = view.getByTestId("scroller") as HTMLElement;
  setMetrics(el, { scrollHeight: 1000, clientHeight: 100, ...metrics });
  return { ...view, el };
}

describe("ScrollShadow", () => {
  it("carries the fade size as a custom property and marks its orientation", () => {
    const { el } = vertical();

    expect(el).toHaveAttribute("data-scroll-shadow");
    expect(el.getAttribute("data-orientation")).toBe("vertical");
    expect(el.style.getPropertyValue("--scroll-shadow-size")).toBe("48px");
  });

  it("accepts an explicit size and a foreign element type", () => {
    const { container } = render(
      <ScrollShadow as="section" size={24}>
        x
      </ScrollShadow>,
    );
    const el = container.querySelector("section") as HTMLElement;

    expect(el.style.getPropertyValue("--scroll-shadow-size")).toBe("24px");
    expect(el.getAttribute("data-orientation")).toBe("vertical");
  });

  it("reports only the bottom fade at the top of an overflowing box", () => {
    const { el } = vertical({ scrollTop: 0 });

    fireEvent.scroll(el);

    expect(el.dataset.bottomScroll).toBe("true");
    expect(el.dataset.topScroll).toBe("false");
    expect(el.dataset.topBottomScroll).toBeUndefined();
  });

  it("reports both fades mid-scroll and only the top one at the end", () => {
    const { el } = vertical({ scrollTop: 400 });

    fireEvent.scroll(el);
    expect(el.dataset.topBottomScroll).toBe("true");

    setMetrics(el, { scrollTop: 900 });
    fireEvent.scroll(el);
    expect(el.dataset.topScroll).toBe("true");
    expect(el.dataset.bottomScroll).toBe("false");
  });

  it("leaves every fade off when the content fits", () => {
    const { el } = vertical({ scrollTop: 0, scrollHeight: 100, clientHeight: 100 });

    fireEvent.scroll(el);

    expect(el.dataset.topScroll).toBe("false");
    expect(el.dataset.bottomScroll).toBe("false");
  });

  it("ignores the first pixels of scroll inside the offset band", () => {
    const { el } = vertical({ scrollTop: 5 }, { offset: 20 });

    fireEvent.scroll(el);

    expect(el.dataset.topScroll).toBe("false");
    expect(el.dataset.bottomScroll).toBe("true");
  });

  it("suppresses the fades it is told to hide", () => {
    const { el } = vertical({ scrollTop: 400 }, { hideTopShadow: true, hideBottomShadow: true });

    fireEvent.scroll(el);

    expect(el.dataset.topScroll).not.toBe("true");
    expect(el.dataset.bottomScroll).not.toBe("true");
  });

  it("clears every attribute when switched off", () => {
    const { el } = vertical({ scrollTop: 400 }, { isEnabled: false });

    fireEvent.scroll(el);

    expect(el.dataset.topScroll).toBeUndefined();
    expect(el.dataset.bottomScroll).toBeUndefined();
    expect(el.dataset.topBottomScroll).toBeUndefined();
  });

  it("tracks a horizontal scroller with left and right attributes", () => {
    const view = render(<ScrollShadow orientation="horizontal" data-testid="wide"><div /></ScrollShadow>);
    const el = view.getByTestId("wide") as HTMLElement;
    setMetrics(el, { scrollLeft: 0, scrollWidth: 1000, clientWidth: 100 });

    fireEvent.scroll(el);

    expect(el.dataset.rightScroll).toBe("true");
    expect(el.dataset.leftScroll).toBe("false");
    expect(el.getAttribute("data-orientation")).toBe("horizontal");

    setMetrics(el, { scrollLeft: 500 });
    fireEvent.scroll(el);
    expect(el.dataset.leftRightScroll).toBe("true");
  });

  it("reports visibility transitions in order to its owner", () => {
    const seen: ScrollShadowVisibility[] = [];
    const { el } = vertical({ scrollTop: 0 }, { onVisibilityChange: (state: ScrollShadowVisibility) => seen.push(state) });

    fireEvent.scroll(el);
    setMetrics(el, { scrollTop: 400 });
    fireEvent.scroll(el);
    setMetrics(el, { scrollTop: 900 });
    fireEvent.scroll(el);

    expect(seen).toEqual(["bottom", "both", "top"]);
  });

  it("stops observing when it unmounts", () => {
    const disconnect = vi.spyOn(ResizeObserver.prototype, "disconnect");
    const { unmount } = vertical();

    unmount();

    expect(disconnect).toHaveBeenCalled();
    disconnect.mockRestore();
  });
});

describe("useScrollShadow", () => {
  it("drives a scroll container the component does not own", () => {
    function Host() {
      const ref = React.useRef<HTMLDivElement>(null);
      useScrollShadow(ref, { orientation: "vertical" });
      return <div ref={ref} data-testid="foreign">owned elsewhere</div>;
    }

    const { getByTestId } = render(<Host />);
    const el = getByTestId("foreign") as HTMLElement;
    setMetrics(el, { scrollTop: 300, scrollHeight: 900, clientHeight: 100 });

    fireEvent.scroll(el);

    // Mid-scroll: the combined attribute replaces the pair.
    expect(el.dataset.topBottomScroll).toBe("true");

    setMetrics(el, { scrollTop: 800 });
    fireEvent.scroll(el);
    expect(el.dataset.topScroll).toBe("true");
  });

  it("does nothing when the ref has no element", () => {
    function Host() {
      useScrollShadow({ current: null }, {});
      return null;
    }

    expect(() => render(<Host />)).not.toThrow();
  });
});
