import { afterEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({ activateSidebarPanel: vi.fn() }));

// The intent module activates the search surface through the dock seam;
// the test asserts the call without registering real sidebar panels.
vi.mock("../../dock/sidebarActions", () => ({
  activateSidebarPanel: h.activateSidebarPanel,
}));

import {
  __resetSearchScopeForTests,
  consumePendingSearchScope,
  requestFolderSearch,
  subscribeSearchScope,
} from "../searchScope";

afterEach(() => {
  __resetSearchScopeForTests();
  vi.clearAllMocks();
});

describe("searchScope intent", () => {
  test("requestFolderSearch stores the pending scope and activates the search surface", () => {
    requestFolderSearch("src/app");
    expect(h.activateSidebarPanel).toHaveBeenCalledWith("right", "search");
    expect(h.activateSidebarPanel).toHaveBeenCalledTimes(1);
    expect(consumePendingSearchScope()).toBe("src/app");
  });

  test("consume returns-and-clears: a second consume is empty", () => {
    requestFolderSearch("docs");
    expect(consumePendingSearchScope()).toBe("docs");
    expect(consumePendingSearchScope()).toBeNull();
  });

  test("consume is empty when nothing was requested", () => {
    expect(consumePendingSearchScope()).toBeNull();
  });

  test("a later request overwrites the pending scope", () => {
    requestFolderSearch("first");
    requestFolderSearch("second");
    expect(consumePendingSearchScope()).toBe("second");
    expect(consumePendingSearchScope()).toBeNull();
  });

  test("subscribers are notified on each request; unsubscribing stops notifications", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeSearchScope(listener);

    requestFolderSearch("a");
    expect(listener).toHaveBeenCalledTimes(1);
    requestFolderSearch("b");
    expect(listener).toHaveBeenCalledTimes(2);

    unsubscribe();
    requestFolderSearch("c");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(consumePendingSearchScope()).toBe("c");
  });

  test("notification does not consume: the scope stays pending for the panel", () => {
    const unsubscribe = subscribeSearchScope(() => {
      // A listener that ignores the notification must not lose the scope.
    });
    requestFolderSearch("keep-me");
    unsubscribe();
    expect(consumePendingSearchScope()).toBe("keep-me");
  });
});
