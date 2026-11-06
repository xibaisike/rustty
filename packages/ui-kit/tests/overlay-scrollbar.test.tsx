// OverlayScrollbar (design.md Decision 3, follow-up restored) — ported from
// OpenChamber's OverlayScrollbar.test.tsx (bun/happy-dom -> vitest/jsdom).
// jsdom has no layout, so scroller geometry is faked per element, animation
// frames and resize callbacks are driven by hand, and pointer capture is
// stubbed on the thumb. The store seam is exercised through the `alwaysVisible`
// prop and the `UiKitProvider` flag instead of `useUIStore`.
import { act, render, type RenderResult } from "@testing-library/react";
import React, { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { UiKitProvider } from "../src/i18n";
import { OverlayScrollbar } from "../src/components/OverlayScrollbar";

type TestProps = Partial<React.ComponentProps<typeof OverlayScrollbar>>;

class TestResizeObserver implements ResizeObserver {
  static instances: TestResizeObserver[] = [];

  private readonly callback: ResizeObserverCallback;
  disconnectCount = 0;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    TestResizeObserver.instances.push(this);
  }

  disconnect(): void {
    this.disconnectCount += 1;
  }

  observe(): void {}
  unobserve(): void {}

  trigger(): void {
    this.callback([], this);
  }
}

const flushFrames = async (pending: Map<number, FrameRequestCallback>) => {
  await act(async () => {
    const frames = Array.from(pending.values());
    pending.clear();
    frames.forEach((callback) => callback(performance.now()));
  });
};

const waitFor = async (check: () => boolean, timeoutMs = 2_000) => {
  const startedAt = Date.now();
  while (!check() && Date.now() - startedAt < timeoutMs) {
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const settle = async (ms: number) => {
  await new Promise((resolve) => setTimeout(resolve, ms));
};

describe("OverlayScrollbar", () => {
  let scroller: HTMLElement;
  let containerRef: React.RefObject<HTMLElement | null>;
  let view: RenderResult;
  let scrollTop: number;
  let scrollLeft: number;
  let scrollbarCommits: number;
  let verticalLayoutReads: number;
  let horizontalLayoutReads: number;
  let pendingFrames: Map<number, FrameRequestCallback>;
  let nextFrameId: number;

  const scrollbar = () => view.container.querySelector<HTMLElement>(".overlay-scrollbar")!;
  const verticalThumb = () =>
    view.container.querySelector<HTMLElement>('[data-overlay-scrollbar-thumb="vertical"]')!;
  const horizontalThumb = () =>
    view.container.querySelector<HTMLElement>('[data-overlay-scrollbar-thumb="horizontal"]')!;

  const tree = (props: TestProps, providerFlag?: boolean) => {
    const leaf = (
      <Profiler id="overlay-scrollbar" onRender={() => { scrollbarCommits += 1; }}>
        <OverlayScrollbar containerRef={containerRef} disableHorizontal {...props} />
      </Profiler>
    );
    return providerFlag === undefined ? leaf : <UiKitProvider alwaysShowScrollbars={providerFlag}>{leaf}</UiKitProvider>;
  };

  // Mounts on the first call, re-renders on every later one — the upstream
  // suite re-called root.render the same way; steady re-renders must not
  // rebind browser resources.
  const commit = async (props: TestProps = {}, providerFlag?: boolean) => {
    if (!view) view = render(tree(props, providerFlag));
    else await act(async () => { view.rerender(tree(props, providerFlag)); });
    await flushFrames(pendingFrames);
  };

  const scroll = () => scroller.dispatchEvent(new Event("scroll"));

  beforeEach(() => {
    pendingFrames = new Map();
    nextFrameId = 1;
    TestResizeObserver.instances = [];
    view = undefined as unknown as RenderResult;

    vi.stubGlobal("ResizeObserver", TestResizeObserver);
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      const id = nextFrameId++;
      pendingFrames.set(id, callback);
      return id;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      pendingFrames.delete(id);
    });

    scroller = document.createElement("div");
    document.body.append(scroller);
    containerRef = { current: scroller };
    scrollTop = 0;
    scrollLeft = 0;
    scrollbarCommits = 0;
    verticalLayoutReads = 0;
    horizontalLayoutReads = 0;

    // Geometry: a 100px viewport over 500px of content vertically, none
    // horizontally until a test raises scrollWidth.
    Object.defineProperties(scroller, {
      clientHeight: {
        configurable: true,
        get: () => {
          verticalLayoutReads += 1;
          return 100;
        },
      },
      scrollHeight: {
        configurable: true,
        get: () => {
          verticalLayoutReads += 1;
          return 500;
        },
      },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      },
      clientWidth: {
        configurable: true,
        get: () => {
          horizontalLayoutReads += 1;
          return 100;
        },
      },
      scrollWidth: {
        configurable: true,
        get: () => {
          horizontalLayoutReads += 1;
          return 100;
        },
      },
      scrollLeft: {
        configurable: true,
        get: () => scrollLeft,
        set: (value: number) => {
          scrollLeft = value;
        },
      },
    });
  });

  afterEach(() => {
    act(() => {
      if (view) view.unmount();
    });
    scroller.remove();
    vi.unstubAllGlobals();
  });

  it("starts hidden and hides again after scrolling by default", async () => {
    await commit({ hideDelayMs: 10 });
    expect(scrollbar().dataset.visible).toBe("false");
    scroll();
    expect(scrollbar().dataset.visible).toBe("true");
    // The hide timer is 10ms, but a busy runner can fire timers late; wait for
    // the state instead of a fixed pause.
    await waitFor(() => scrollbar().dataset.visible === "false");
    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("shows overflowing thumbs immediately and keeps them visible without user input", async () => {
    await commit({ hideDelayMs: 10, suppressVisibility: true, userIntentOnly: true, alwaysVisible: true });
    expect(scrollbar().dataset.visible).toBe("true");
    expect(verticalThumb().hidden).toBe(false);
    expect(horizontalThumb().hidden).toBe(true);

    verticalLayoutReads = 0;
    scrollbarCommits = 0;
    scrollTop = 200;
    for (let i = 0; i < 100; i += 1) scroll();
    expect(pendingFrames.size).toBe(1);
    await flushFrames(pendingFrames);
    await settle(30);
    expect(scrollbar().dataset.visible).toBe("true");
    expect(verticalThumb().style.transform).toBe("translate3d(0, 34px, 0)");
    expect(verticalLayoutReads).toBe(0);
    expect(scrollbarCommits).toBe(0);
  });

  it("cancels an existing hide timer when the always-visible preference changes", async () => {
    await commit({ hideDelayMs: 10 });
    scroll();
    await commit({ hideDelayMs: 10, alwaysVisible: true });
    await settle(30);
    expect(scrollbar().dataset.visible).toBe("true");
    // Preference changes update the mounted binding; no rebinding happens.
    expect(TestResizeObserver.instances).toHaveLength(1);
    expect(TestResizeObserver.instances[0]?.disconnectCount).toBe(1); // observeSizes' own disconnect

    await commit({ hideDelayMs: 10, alwaysVisible: false });
    expect(scrollbar().dataset.visible).toBe("false");
    scroll();
    expect(scrollbar().dataset.visible).toBe("true");
    await settle(30);
    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("defaults always-visible to the UiKitProvider seam and lets the prop override it", async () => {
    await commit({}, true);
    expect(scrollbar().dataset.visible).toBe("true");

    await commit({ alwaysVisible: false }, true);
    expect(scrollbar().dataset.visible).toBe("false");
    scroll();
    expect(scrollbar().dataset.visible).toBe("true");
  });

  it("keeps non-overflowing axes hidden and responds to content resizing in always-visible mode", async () => {
    let contentHeight = 100;
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => contentHeight });
    Object.defineProperty(scroller, "scrollWidth", { configurable: true, get: () => 300 });
    await commit({ alwaysVisible: true, disableHorizontal: false });
    expect(verticalThumb().hidden).toBe(true);
    expect(horizontalThumb().hidden).toBe(false);

    contentHeight = 500;
    TestResizeObserver.instances[0]?.trigger();
    expect(verticalThumb().hidden).toBe(false);
    contentHeight = 100;
    TestResizeObserver.instances[0]?.trigger();
    expect(verticalThumb().hidden).toBe(true);
  });

  it("drops stale thumbs and pending work when the scrolling element disappears or is replaced", async () => {
    await commit({ alwaysVisible: true });
    scroll();
    expect(pendingFrames.size).toBe(1);

    containerRef.current = null;
    await commit({ alwaysVisible: true });
    expect(pendingFrames.size).toBe(0);
    expect(scrollbar().dataset.visible).toBe("false");
    expect(verticalThumb().hidden).toBe(true);
    scroll();
    expect(pendingFrames.size).toBe(0);

    const replacement = document.createElement("div");
    Object.defineProperties(replacement, {
      clientHeight: { value: 100 },
      scrollHeight: { value: 100 },
    });
    containerRef.current = replacement;
    await commit({ alwaysVisible: true });
    expect(scrollbar().dataset.visible).toBe("true");
    expect(verticalThumb().hidden).toBe(true);

    containerRef.current = scroller;
    await commit({ alwaysVisible: true });
    expect(verticalThumb().hidden).toBe(false);
    expect(scrollbar().dataset.visible).toBe("true");
    replacement.dispatchEvent(new Event("scroll"));
    expect(pendingFrames.size).toBe(0);
    scroll();
    expect(pendingFrames.size).toBe(1);
    replacement.remove();
  });

  it("moves the thumb without rereading layout during steady scrolling", async () => {
    await commit({ alwaysVisible: true });
    scrollbarCommits = 0;
    verticalLayoutReads = 0;
    horizontalLayoutReads = 0;

    scrollTop = 200;
    scroll();
    await flushFrames(pendingFrames);

    expect(verticalThumb().style.transform).toBe("translate3d(0, 34px, 0)");
    expect(verticalThumb().style.top).toBe("");
    expect(verticalLayoutReads).toBe(0);
    expect(horizontalLayoutReads).toBe(0);
    expect(scrollbarCommits).toBe(0);
  });

  it("keeps the vertical track clear of a reserved top area", async () => {
    await commit({ alwaysVisible: true, verticalTrackStart: 32 });
    // Track: 100 - 8*2 - 32 = 52px; thumb: max(32, 100/500 * 52) = 32px.
    expect(verticalThumb().style.height).toBe("32px");
    expect(verticalThumb().style.transform).toBe("translate3d(0, 40px, 0)");

    scrollTop = 400;
    scroll();
    await flushFrames(pendingFrames);
    // At the end the thumb's bottom sits on the usual bottom inset: 60 + 32 = 100 - 8.
    expect(verticalThumb().style.transform).toBe("translate3d(0, 60px, 0)");
  });

  it("coalesces scroll and resize updates into one animation frame", async () => {
    await commit();

    scroll();
    TestResizeObserver.instances[0]?.trigger();

    expect(pendingFrames.size).toBe(1);
  });

  it("measures a resize inside the observer callback and leaves unchanged thumbs alone", async () => {
    await commit({ alwaysVisible: true });
    const vertical = verticalThumb();
    let thumbWrites = 0;
    const observer = new MutationObserver((records) => { thumbWrites += records.length; });
    observer.observe(vertical, { attributes: true });
    verticalLayoutReads = 0;

    TestResizeObserver.instances[0]?.trigger();
    await settle(0);
    observer.disconnect();

    expect(verticalLayoutReads).toBeGreaterThan(0);
    expect(pendingFrames.size).toBe(0);
    // Same geometry: the thumb's position style is rewritten, its size and
    // visibility are not.
    expect(thumbWrites).toBeLessThanOrEqual(1);
    expect(vertical.hidden).toBe(false);
  });

  it("reads both axes before writing updated thumb sizes", async () => {
    let clientHeight = 100;
    let verticalHeightDuringHorizontalRead = "";
    let captureHorizontalRead = false;
    Object.defineProperties(scroller, {
      clientHeight: { configurable: true, get: () => clientHeight },
      clientWidth: {
        configurable: true,
        get: () => {
          if (captureHorizontalRead) {
            verticalHeightDuringHorizontalRead = verticalThumb().style.height;
          }
          return 100;
        },
      },
      scrollWidth: { configurable: true, get: () => 300 },
    });
    await commit({ alwaysVisible: true, disableHorizontal: false });

    clientHeight = 200;
    captureHorizontalRead = true;
    TestResizeObserver.instances[0]?.trigger();

    expect(verticalHeightDuringHorizontalRead).toBe("32px");
    // 200/500 * 184 = 73.60000000000001: the CSS number keeps JS float noise,
    // so compare the parsed value, not the string.
    expect(parseFloat(verticalThumb().style.height)).toBeCloseTo(73.6, 1);
  });

  it("keeps the resize observer connected when visibility is suppressed", async () => {
    await commit({ suppressVisibility: false });
    expect(TestResizeObserver.instances).toHaveLength(1);
    const disconnectCount = TestResizeObserver.instances[0]?.disconnectCount;

    await commit({ suppressVisibility: true });

    expect(TestResizeObserver.instances).toHaveLength(1);
    expect(TestResizeObserver.instances[0]?.disconnectCount).toBe(disconnectCount);
  });

  // jsdom has no pointer capture; the drag tests stub it on the thumb itself.
  const stubCapture = (thumb: HTMLElement) => {
    Object.assign(thumb, {
      setPointerCapture: () => {},
      releasePointerCapture: () => {},
      hasPointerCapture: () => false,
    });
  };

  const pointer = (type: string, init: PointerEventInit) =>
    new PointerEvent(type, { bubbles: true, ...init });

  it("uses the rendered thumb travel when dragging", async () => {
    await commit({ alwaysVisible: true });
    const thumb = verticalThumb();
    stubCapture(thumb);

    thumb.dispatchEvent(pointer("pointerdown", { clientY: 0, pointerId: 1 }));
    thumb.dispatchEvent(pointer("pointermove", { clientY: 26, pointerId: 1 }));
    expect(scrollTop).toBe(200);
    thumb.dispatchEvent(pointer("pointerup", { clientY: 26, pointerId: 1 }));
    thumb.dispatchEvent(pointer("pointermove", { clientY: 52, pointerId: 1 }));
    expect(scrollTop).toBe(200);
  });

  it("reports a thumb drag to the owner, which the scroller itself never sees", async () => {
    let dragStarts = 0;
    await commit({ alwaysVisible: true, onThumbDragStart: () => { dragStarts += 1; } });
    const thumb = verticalThumb();
    stubCapture(thumb);

    thumb.dispatchEvent(pointer("pointerdown", { clientY: 0, pointerId: 1 }));
    expect(dragStarts).toBe(1);
    thumb.dispatchEvent(pointer("pointerup", { clientY: 0, pointerId: 1 }));
  });

  it("keeps the minimum thumb size within a short track", async () => {
    Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 40 });

    await commit({ alwaysVisible: true });

    expect(verticalThumb().style.height).toBe("24px");
  });

  it("applies visibility suppression without reconnecting the scrollbar", async () => {
    await commit({ suppressVisibility: false });
    scroll();
    expect(scrollbar().dataset.visible).toBe("true");

    await commit({ suppressVisibility: true });

    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("shows user-intent-only scrollbars for user scrolling but not programmatic scrolling", async () => {
    await commit({ userIntentOnly: true });

    scroll();
    expect(scrollbar().dataset.visible).toBe("false");

    scroller.dispatchEvent(new WheelEvent("wheel"));
    scroll();
    expect(scrollbar().dataset.visible).toBe("true");
  });

  it("measures a right-to-left scroller from the content edge", async () => {
    // In RTL, scrollLeft starts negative: the thumb maps from scrollWidth - clientWidth.
    Object.defineProperty(scroller, "scrollWidth", { configurable: true, get: () => 300 });
    scroller.setAttribute("dir", "rtl");
    await commit({ alwaysVisible: true, disableHorizontal: false });

    scrollLeft = -100;
    scroll();
    await flushFrames(pendingFrames);

    // Track 84px, thumb 32px, scale (84-32)/200 = 0.26: 8 + (200 - 100) * 0.26.
    expect(horizontalThumb().style.transform).toBe("translate3d(34px, 0, 0)");
  });

  it("re-measures on hover so a horizontally overflowing container shows its horizontal thumb", async () => {
    await commit({ disableHorizontal: false });

    // Horizontal overflow appears after mount without a resize, so the mount
    // measure saw no overflow and the thumb is hidden. The hover re-measure is
    // the only path that can reveal it now (no ResizeObserver is triggered here).
    expect(horizontalThumb().hidden).toBe(true);
    Object.defineProperty(scroller, "scrollWidth", { configurable: true, get: () => 300 });

    scroller.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" }));
    await flushFrames(pendingFrames);

    expect(scrollbar().dataset.visible).toBe("true");
    expect(horizontalThumb().hidden).toBe(false);
    expect(horizontalThumb().style.width).not.toBe("");
  });

  it("keeps the horizontal thumb hidden on hover when there is no horizontal overflow", async () => {
    await commit({ disableHorizontal: false });
    expect(horizontalThumb().hidden).toBe(true);
    scroller.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" }));
    await flushFrames(pendingFrames);

    expect(horizontalThumb().hidden).toBe(true);
  });

  it("does not reveal the thumb on touch taps (pointerType guard)", async () => {
    await commit();
    scroller.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "touch" }));
    await flushFrames(pendingFrames);

    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("keeps the thumb visible while the pointer crosses from container onto the thumb", async () => {
    await commit({ hideDelayMs: 10 });
    const thumb = verticalThumb();

    // Enter the container: thumb reveals.
    scroller.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" }));
    expect(scrollbar().dataset.visible).toBe("true");

    // Leave the container (pointer moves toward the sibling thumb): this arms
    // the hide timer. The thumb's pointerover fires after the container's
    // pointerleave, so the fire-time re-check must keep the thumb visible.
    scroller.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, pointerType: "mouse" }));
    thumb.dispatchEvent(new PointerEvent("pointerover", { bubbles: true, pointerType: "mouse" }));
    await settle(30);

    expect(scrollbar().dataset.visible).toBe("true");
    thumb.dispatchEvent(new PointerEvent("pointerout", { bubbles: true, pointerType: "mouse" }));
    await settle(30);
    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("refreshes the vertical thumb on hover after hidden programmatic scrolling", async () => {
    await commit({ userIntentOnly: true });
    scrollTop = 200;
    scroll();
    await flushFrames(pendingFrames);
    expect(verticalThumb().style.transform).toBe("translate3d(0, 8px, 0)");
    horizontalLayoutReads = 0;

    scroller.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    await flushFrames(pendingFrames);
    expect(scrollbar().dataset.visible).toBe("true");
    expect(verticalThumb().style.transform).toBe("translate3d(0, 34px, 0)");
    expect(horizontalLayoutReads).toBe(0);
  });

  it("keeps a hovered user-intent scrollbar visible and positioned during programmatic scrolling", async () => {
    await commit({ userIntentOnly: true });
    scroller.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    await flushFrames(pendingFrames);
    verticalLayoutReads = 0;
    horizontalLayoutReads = 0;
    scrollbarCommits = 0;

    scrollTop = 200;
    for (let i = 0; i < 100; i += 1) scroll();
    await flushFrames(pendingFrames);
    expect(scrollbar().dataset.visible).toBe("true");
    expect(verticalThumb().style.transform).toBe("translate3d(0, 34px, 0)");
    expect(verticalLayoutReads).toBe(0);
    expect(horizontalLayoutReads).toBe(0);
    expect(scrollbarCommits).toBe(0);
  });

  it("restores hover visibility and position when programmatic suppression ends", async () => {
    await commit({ userIntentOnly: true, suppressVisibility: true });
    scroller.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    scrollTop = 200;
    scroll();
    expect(scrollbar().dataset.visible).toBe("false");

    await commit({ userIntentOnly: true, suppressVisibility: false });
    expect(scrollbar().dataset.visible).toBe("true");
    expect(verticalThumb().style.transform).toBe("translate3d(0, 34px, 0)");
    expect(TestResizeObserver.instances).toHaveLength(1);

    await commit({ userIntentOnly: true, suppressVisibility: true });
    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("turning off always-visible retains hover until the mouse leaves", async () => {
    await commit({ hideDelayMs: 10, alwaysVisible: true });
    scroller.dispatchEvent(new PointerEvent("pointerenter", { pointerType: "mouse" }));
    await commit({ hideDelayMs: 10, alwaysVisible: false });
    await settle(30);
    expect(scrollbar().dataset.visible).toBe("true");

    scroller.dispatchEvent(new PointerEvent("pointerleave", { pointerType: "mouse" }));
    await settle(30);
    expect(scrollbar().dataset.visible).toBe("false");
  });

  it("hides the thumb after the pointer leaves the container", async () => {
    await commit({ hideDelayMs: 0 });
    scroller.dispatchEvent(new PointerEvent("pointerenter", { bubbles: false, pointerType: "mouse" }));
    expect(scrollbar().dataset.visible).toBe("true");

    scroller.dispatchEvent(new PointerEvent("pointerleave", { bubbles: false, pointerType: "mouse" }));

    // The hide path is a setTimeout (hideDelayMs: 0 still schedules a 0ms
    // timer). Timers are real, so let the macrotask fire; frames alone are not
    // enough.
    await settle(5);

    expect(scrollbar().dataset.visible).toBe("false");
  });
});
