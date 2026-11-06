import { act, cleanup, render } from "@testing-library/react";
import { useLayoutEffect, useRef } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { useOpenUntilSettled } from "../hooks/useOpenUntilSettled";
import { beginLayoutAnimation, LAYOUT_ANIMATION_MS } from "../layoutAnimation";

/**
 * What the zone frame does: begin the animation on a toggle, then read the
 * hook (port of the reference probe).
 */
function Probe({
  isOpen,
  onValue,
}: {
  isOpen: boolean;
  onValue: (value: boolean) => void;
}) {
  const previous = useRef(isOpen);
  useLayoutEffect(() => {
    if (previous.current === isOpen) return;
    previous.current = isOpen;
    beginLayoutAnimation(LAYOUT_ANIMATION_MS);
  }, [isOpen]);
  onValue(useOpenUntilSettled(isOpen));
  return null;
}

type FrameCallback = (time: number) => void;
let frames: FrameCallback[] = [];

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    vi.advanceTimersByTime(LAYOUT_ANIMATION_MS + 10);
    for (const frame of frames.splice(0)) frame(0);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  frames = [];
  vi.stubGlobal(
    "requestAnimationFrame",
    (callback: FrameCallback) => (frames.push(callback), frames.length - 1),
  );
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
  window.matchMedia = vi.fn().mockImplementation(() => ({
    matches: false,
    media: "",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("useOpenUntilSettled", () => {
  test("starts from the initial state without an animation", () => {
    let value: boolean | undefined;
    act(() => {
      render(<Probe isOpen={false} onValue={(v) => (value = v)} />);
    });
    expect(value).toBe(false);
  });

  test("is shown at once on open, in the same render", () => {
    let value: boolean | undefined;
    const view = render(<Probe isOpen={false} onValue={(v) => (value = v)} />);
    act(() => {
      view.rerender(<Probe isOpen={true} onValue={(v) => (value = v)} />);
    });
    expect(value).toBe(true);
  });

  test("stays shown through the closing animation and hides when it settles", async () => {
    let value: boolean | undefined;
    const view = render(<Probe isOpen={true} onValue={(v) => (value = v)} />);
    act(() => {
      view.rerender(<Probe isOpen={false} onValue={(v) => (value = v)} />);
    });
    expect(value).toBe(true);
    await settle();
    expect(value).toBe(false);
  });

  test("a reopen during the closing animation never hides", async () => {
    const values: boolean[] = [];
    const view = render(
      <Probe isOpen={true} onValue={(v) => values.push(v)} />,
    );
    act(() => {
      view.rerender(<Probe isOpen={false} onValue={(v) => values.push(v)} />);
    });
    act(() => {
      view.rerender(<Probe isOpen={true} onValue={(v) => values.push(v)} />);
    });
    await settle();
    expect(values.includes(false)).toBe(false);
  });

  test("the settle callback is cancelled when the owner unmounts mid-animation", async () => {
    const values: boolean[] = [];
    const view = render(
      <Probe isOpen={true} onValue={(v) => values.push(v)} />,
    );
    act(() => {
      view.rerender(<Probe isOpen={false} onValue={(v) => values.push(v)} />);
    });
    act(() => {
      view.unmount();
    });
    const before = values.length;
    await settle();
    // Nothing ran after the unmount: the queued settle was cancelled.
    expect(values.length).toBe(before);
    expect(values[values.length - 1]).toBe(true);
  });
});
