import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// jsdom ships neither observer. ui-kit primitives this kit composes (command
// lists, scroll-shadow surfaces) measure through ResizeObserver, so the
// harness gives them a no-op that records the observed target instead.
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

// jsdom has no scrolling at all; views that navigate outline entries use
// scrollIntoView (task 5.3), so keep a no-op stand-in.
if (!Element.prototype.scrollIntoView) {
  Element.prototype.scrollIntoView = () => {};
}

// Streaming output coalesces per animation frame (design D8); jsdom only
// ships rAF under `pretendToBeVisual`, so the harness keeps a timeout-backed
// stand-in for environments without it.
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

// TextEncoder/TextDecoder back the adapter byte buffers (task 3.1) and the
// raw-byte sidecar (task 3.3); node provides both, but keep the guard so a
// future environment swap fails loudly here instead of mid-stream.
if (typeof globalThis.TextDecoder !== "function" || typeof globalThis.TextEncoder !== "function") {
  throw new Error("vitest.setup: TextEncoder/TextDecoder must be available for the xterm-kit byte pipeline");
}
