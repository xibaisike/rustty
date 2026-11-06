import { afterEach, describe, expect, test, vi } from "vitest";
import {
  notifyZoneResizeSettled,
  onZoneResizeSettled,
  resetZoneResizeSettledForTests,
} from "../zone/zoneResizeSettle";

describe("zone resize settle signal", () => {
  afterEach(() => {
    resetZoneResizeSettledForTests();
  });

  test("one release reaches every watching terminal", () => {
    const first = vi.fn();
    const second = vi.fn();
    const offFirst = onZoneResizeSettled(first);
    onZoneResizeSettled(second);

    notifyZoneResizeSettled();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);

    offFirst();
    notifyZoneResizeSettled();
    expect(first).toHaveBeenCalledTimes(1); // unsubscribed: no second notice
    expect(second).toHaveBeenCalledTimes(2);

    resetZoneResizeSettledForTests();
  });

  test("a watcher that goes away during an emit is not called", () => {
    const second = vi.fn();
    let offSecond = () => {};
    // The first watcher disposes the second, as a terminal unmount would.
    onZoneResizeSettled(() => {
      offSecond();
    });
    offSecond = onZoneResizeSettled(second);

    notifyZoneResizeSettled();
    expect(second).not.toHaveBeenCalled();
  });

  test("an emit with no watchers is a no-op", () => {
    expect(() => notifyZoneResizeSettled()).not.toThrow();
  });
});
