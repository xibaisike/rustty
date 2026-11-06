import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  beginLayoutAnimation,
  cancelWhenLayoutSettled,
  isLayoutAnimating,
  runWhenLayoutSettled,
} from "../layoutAnimation";

/**
 * The util drives real timers (setTimeout + requestAnimationFrame); tests
 * freeze time and run the animation frame queue by hand.
 */

type FrameCallback = (time: number) => void;

let frames: FrameCallback[] = [];
let reducedMotion = false;

function runFrame(): void {
  const due = frames.splice(0);
  for (const frame of due) frame(0);
}

async function wait(ms: number): Promise<void> {
  await Promise.resolve();
  vi.advanceTimersByTime(ms);
  await Promise.resolve();
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  reducedMotion = false;
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: reducedMotion && query.includes("prefers-reduced-motion"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal(
    "requestAnimationFrame",
    (callback: FrameCallback) => (frames.push(callback), frames.length - 1),
  );
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
  document.documentElement.removeAttribute("data-panel-animating");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("layoutAnimation", () => {
  test("runs a task at once when nothing animates", () => {
    let runs = 0;
    runWhenLayoutSettled(() => {
      runs += 1;
    });
    expect(runs).toBe(1);
    expect(isLayoutAnimating()).toBe(false);
  });

  test("holds tasks until one frame after the duration, then runs each once", async () => {
    let pins = 0;
    const pin = () => {
      pins += 1;
    };
    beginLayoutAnimation(5);
    expect(isLayoutAnimating()).toBe(true);
    expect(document.documentElement.hasAttribute("data-panel-animating")).toBe(
      true,
    );

    // The same task queued on every frame of the animation runs once.
    runWhenLayoutSettled(pin);
    runWhenLayoutSettled(pin);
    runWhenLayoutSettled(pin);
    await wait(10);
    expect(pins).toBe(0);
    expect(isLayoutAnimating()).toBe(true);

    runFrame();
    expect(pins).toBe(1);
    expect(isLayoutAnimating()).toBe(false);
    expect(document.documentElement.hasAttribute("data-panel-animating")).toBe(
      false,
    );
  });

  test("a second animation extends the first instead of settling in between", async () => {
    let runs = 0;
    beginLayoutAnimation(5);
    runWhenLayoutSettled(() => {
      runs += 1;
    });
    await wait(3);
    beginLayoutAnimation(15);
    await wait(8);
    runFrame();
    expect(runs).toBe(0);
    await wait(12);
    runFrame();
    expect(runs).toBe(1);
  });

  test("with reduced motion the animation ends on the next frame", async () => {
    reducedMotion = true;
    let runs = 0;
    beginLayoutAnimation(500);
    runWhenLayoutSettled(() => {
      runs += 1;
    });
    await wait(2);
    runFrame();
    expect(runs).toBe(1);
  });

  test("a cancelled task does not run", async () => {
    let runs = 0;
    const task = () => {
      runs += 1;
    };
    beginLayoutAnimation(1);
    runWhenLayoutSettled(task);
    cancelWhenLayoutSettled(task);
    await wait(5);
    runFrame();
    expect(runs).toBe(0);
  });
});
