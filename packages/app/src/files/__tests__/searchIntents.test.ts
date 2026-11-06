import { afterEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({ activateSidebarPanel: vi.fn() }));

// The intent module activates the search surface through the dock seam;
// the test asserts the call without registering real sidebar panels.
vi.mock("../../dock/sidebarActions", () => ({
  activateSidebarPanel: h.activateSidebarPanel,
}));

import {
  __resetSearchModeForTests,
  consumePendingSearchMode,
  requestSearchMode,
  subscribeSearchMode,
} from "../searchIntents";

afterEach(() => {
  __resetSearchModeForTests();
  vi.clearAllMocks();
});

describe("searchMode intent", () => {
  test("requestSearchMode stores the pending mode and activates the search surface", () => {
    requestSearchMode("content");
    expect(h.activateSidebarPanel).toHaveBeenCalledWith("right", "search");
    expect(h.activateSidebarPanel).toHaveBeenCalledTimes(1);
    expect(consumePendingSearchMode()).toBe("content");
  });

  test("consume returns-and-clears: a second consume is empty", () => {
    requestSearchMode("filename");
    expect(consumePendingSearchMode()).toBe("filename");
    expect(consumePendingSearchMode()).toBeNull();
  });

  test("consume is empty when nothing was requested", () => {
    expect(consumePendingSearchMode()).toBeNull();
  });

  test("a later request overwrites the pending mode", () => {
    requestSearchMode("filename");
    requestSearchMode("content");
    expect(consumePendingSearchMode()).toBe("content");
    expect(consumePendingSearchMode()).toBeNull();
  });

  test("subscribers are notified on each request; unsubscribing stops notifications", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSearchMode(listener);

    requestSearchMode("content");
    expect(listener).toHaveBeenCalledTimes(1);
    requestSearchMode("filename");
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    requestSearchMode("content");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(consumePendingSearchMode()).toBe("content");
  });

  test("notification does not consume: the mode stays pending for the panel", () => {
    const unsubscribe = subscribeSearchMode(() => {});
    requestSearchMode("filename");
    unsubscribe();
    expect(consumePendingSearchMode()).toBe("filename");
  });
});
