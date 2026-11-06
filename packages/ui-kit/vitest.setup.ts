import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// jsdom ships neither observer. cmdk's list and the scroll-shadow hook both
// measure through ResizeObserver, so the harness gives them a no-op that
// records the observed target instead.
class ResizeObserverShim {
  observe() {}
  unobserve() {}
  disconnect() {}
}

class IntersectionObserverShim {
  observe() {}
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return [];
  }
}

if (!("ResizeObserver" in globalThis)) {
  Object.defineProperty(globalThis, "ResizeObserver", { value: ResizeObserverShim, writable: true, configurable: true });
}

if (!("IntersectionObserver" in globalThis)) {
  Object.defineProperty(globalThis, "IntersectionObserver", {
    value: IntersectionObserverShim,
    writable: true,
    configurable: true,
  });
}

// cmdk keeps the highlighted command in view; jsdom has no scrolling at all.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// The overlay scrollbar schedules its per-frame measure/position pass through
// requestAnimationFrame; jsdom only ships it under `pretendToBeVisual`, so the
// harness keeps a timeout-backed stand-in for environments without it.
if (typeof globalThis.requestAnimationFrame !== "function") {
  const frames = new Map<number, (time: number) => void>();
  let nextFrameId = 1;
  globalThis.requestAnimationFrame = (callback) => {
    const id = nextFrameId++;
    frames.set(id, callback);
    setTimeout(() => {
      if (frames.delete(id)) callback(performance.now());
    }, 16);
    return id;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
}
