import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { Xterm } from "../index";
import type { ClientOptions, XtermOptions } from "../index";
import {
  beginLayoutAnimation,
  LAYOUT_ANIMATION_MS,
} from "../../../../dock/layoutAnimation";
import {
  notifyZoneResizeSettled,
  onZoneResizeSettled,
} from "../../../../dock/zone/zoneResizeSettle";

const clientOptions: ClientOptions = {
  rendererType: "dom",
  disableLeaveAlert: false,
  disableResizeOverlay: false,
  enableZmodem: false,
  enableTrzsz: false,
  enableSixel: false,
  unicodeVersion: "11",
  isWindows: false,
  trzszDragInitTimeout: 0,
  closeOnDisconnect: false,
};

const options: XtermOptions = {
  wsUrl: "ws://127.0.0.1:1/ws",
  tokenUrl: "/token",
  flowControl: { limit: 1000, highWater: 800, lowWater: 200 },
  clientOptions,
  termOptions: {},
};

interface FitInternals {
  scheduleFit(): void;
  requestSettleFit(): void;
  fitAddon: { fit: () => void };
  termParent: HTMLElement | null;
}

/**
 * A host body shaped like ContextPanel's: the `--resizing` class marks an
 * in-flight zone resize, exactly like the frame applies it.
 */
function makeHost(resizing: boolean): { host: HTMLElement; parent: HTMLElement } {
  const host = document.createElement("div");
  host.className = `ttyd-zone__body${resizing ? " ttyd-zone__body--resizing" : ""}`;
  const parent = document.createElement("div");
  Object.defineProperties(parent, {
    offsetWidth: { value: 800, configurable: true },
    offsetHeight: { value: 600, configurable: true },
  });
  host.appendChild(parent);
  document.body.appendChild(host);
  return { host, parent };
}

function makeFitter(parent: HTMLElement): { internals: FitInternals; fits: () => number } {
  const xterm = new Xterm(options, () => {});
  const internals = xterm as unknown as FitInternals;
  const fit = vi.fn();
  internals.fitAddon = { fit };
  internals.termParent = parent;
  return { internals, fits: () => fit.mock.calls.length };
}

type FrameCallback = (time: number) => void;
let frames: FrameCallback[] = [];

// DEBOUNCE_MS (private static).
const DEBOUNCE_MS = 100;

/** Advance fake time, then run any animation-settle frames it scheduled. */
function tick(ms: number): void {
  vi.advanceTimersByTime(ms);
  for (const frame of frames.splice(0)) frame(0);
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  vi.stubGlobal("requestAnimationFrame", (cb: FrameCallback) => {
    frames.push(cb);
    return frames.length;
  });
  vi.stubGlobal("cancelAnimationFrame", () => {});
});

afterEach(() => {
  // Drain any pending layout animation so module state does not leak.
  tick(LAYOUT_ANIMATION_MS * 2);
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.replaceChildren();
});

describe("terminal fit-on-settle (design D5)", () => {
  test("a resize drag refits once when it settles, not per follow step", () => {
    const { host, parent } = makeHost(true);
    const { internals, fits } = makeFitter(parent);

    // Follow steps during the drag: size changes arrive, the terminal must
    // not reflow while the handle is down.
    for (let step = 0; step < 4; step += 1) {
      internals.scheduleFit();
      tick(DEBOUNCE_MS);
    }
    expect(fits()).toBe(0);

    // Release: the class leaves, the final size animates. The transition
    // frames keep nudging the observer; the debounce coalesces them into one
    // scheduling pass that lands mid-animation and waits for the settle,
    // which refits exactly once.
    host.classList.remove("ttyd-zone__body--resizing");
    beginLayoutAnimation(LAYOUT_ANIMATION_MS);
    for (let frame = 0; frame < 3; frame += 1) {
      internals.scheduleFit();
      tick(5);
    }
    tick(LAYOUT_ANIMATION_MS);
    expect(fits()).toBe(1);
    tick(LAYOUT_ANIMATION_MS); // nothing further refits
    expect(fits()).toBe(1);
  });

  test("a zone toggle refits within the interaction", () => {
    const { parent } = makeHost(false);
    const { internals, fits } = makeFitter(parent);

    beginLayoutAnimation(LAYOUT_ANIMATION_MS); // open/close begins
    internals.scheduleFit();
    tick(LAYOUT_ANIMATION_MS + 16); // the settle lands in the same interaction
    expect(fits()).toBe(1);
  });

  test("an outside-animation resize still fits promptly", () => {
    const { parent } = makeHost(false);
    const { internals, fits } = makeFitter(parent);
    internals.scheduleFit();
    tick(DEBOUNCE_MS + 1);
    expect(fits()).toBe(1);
  });

  test("window resize no longer drives terminal refits", () => {
    const { parent } = makeHost(false);
    const { fits } = makeFitter(parent);
    window.dispatchEvent(new Event("resize"));
    tick(DEBOUNCE_MS * 2);
    expect(fits()).toBe(0);
  });

  test("a collapsed parent skips the refit", () => {
    const { host, parent } = makeHost(false);
    Object.defineProperties(parent, {
      offsetWidth: { value: 0, configurable: true },
      offsetHeight: { value: 0, configurable: true },
    });
    const { internals, fits } = makeFitter(parent);
    internals.scheduleFit();
    tick(DEBOUNCE_MS + 1);
    expect(fits()).toBe(0);
    expect(host.childElementCount).toBe(1);
  });

  // A drag released with the pointer at rest leaves the frame holding the size
  // its last follow step already applied: nothing changes for the hosts to
  // observe, so the frame announces the settle (ContextPanel → zoneResizeSettle)
  // and `open` registers `requestSettleFit` for exactly this.
  test("an unobservable release still refits, once, at the settle", () => {
    const { host, parent } = makeHost(true);
    const { internals, fits } = makeFitter(parent);
    // The pairing `Xterm.open` installs.
    const unsubscribe = onZoneResizeSettled(() => internals.requestSettleFit());

    // Mid-drag follow steps: every request is suppressed while the handle is down.
    internals.scheduleFit();
    tick(DEBOUNCE_MS);
    expect(fits()).toBe(0);

    // Release: the class leaves, the settle animation begins, the frame notices.
    host.classList.remove("ttyd-zone__body--resizing");
    beginLayoutAnimation(LAYOUT_ANIMATION_MS);
    notifyZoneResizeSettled();
    tick(5);
    expect(fits()).toBe(0); // the notice waits for the settle, like any refit

    tick(LAYOUT_ANIMATION_MS);
    expect(fits()).toBe(1);
    tick(LAYOUT_ANIMATION_MS);
    expect(fits()).toBe(1);

    unsubscribe();
  });

  test("the notice replaces the drag's pending debounce: exactly one refit", () => {
    const { host, parent } = makeHost(true);
    const { internals, fits } = makeFitter(parent);
    const unsubscribe = onZoneResizeSettled(() => internals.requestSettleFit());

    // A follow step's request is still debouncing when the drag ends.
    internals.scheduleFit();
    host.classList.remove("ttyd-zone__body--resizing");
    beginLayoutAnimation(LAYOUT_ANIMATION_MS);
    notifyZoneResizeSettled();

    tick(LAYOUT_ANIMATION_MS + DEBOUNCE_MS * 2);
    expect(fits()).toBe(1);

    unsubscribe();
  });

  test("a notice outside an animation fits within the same frame's work", () => {
    const { parent } = makeHost(false);
    const { internals, fits } = makeFitter(parent);
    const unsubscribe = onZoneResizeSettled(() => internals.requestSettleFit());

    notifyZoneResizeSettled();
    tick(1);
    expect(fits()).toBe(1);

    unsubscribe();
  });

  test("a hidden pane ignores the notice", () => {
    const { parent } = makeHost(false);
    Object.defineProperties(parent, {
      offsetWidth: { value: 0, configurable: true },
      offsetHeight: { value: 0, configurable: true },
    });
    const { internals, fits } = makeFitter(parent);
    const unsubscribe = onZoneResizeSettled(() => internals.requestSettleFit());

    notifyZoneResizeSettled();
    tick(LAYOUT_ANIMATION_MS + DEBOUNCE_MS);
    expect(fits()).toBe(0);

    unsubscribe();
  });
});
