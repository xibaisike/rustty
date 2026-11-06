import { describe, expect, it, vi } from "vitest";

import { createPersistedStore } from "../persistence";

interface Prefs {
  enabled: string[];
}

function store(key = "ttyd-test-prefs") {
  return createPersistedStore<Prefs>({
    key,
    version: 1,
    defaults: () => ({ enabled: [] }),
    parse: (value) => {
      if (
        typeof value === "object" &&
        value !== null &&
        Array.isArray((value as Prefs).enabled) &&
        (value as Prefs).enabled.every((item) => typeof item === "string")
      ) {
        return { enabled: [...(value as Prefs).enabled] };
      }
      return null;
    },
  });
}

describe("createPersistedStore", () => {
  it("returns fresh defaults when nothing is stored", () => {
    window.localStorage.clear();
    const a = store();
    const b = store();
    expect(a.get()).toEqual({ enabled: [] });
    expect(a.get()).not.toBe(b.get());
  });

  it("falls back to defaults on unparseable JSON", () => {
    window.localStorage.setItem("ttyd-test-prefs", "{nope");
    expect(store().get()).toEqual({ enabled: [] });
  });

  it("falls back to defaults when validation rejects the payload", () => {
    window.localStorage.setItem(
      "ttyd-test-prefs",
      JSON.stringify({ v: 1, data: { enabled: [1, 2] } }),
    );
    expect(store().get()).toEqual({ enabled: [] });
  });

  it("falls back to defaults on a version mismatch", () => {
    window.localStorage.setItem(
      "ttyd-test-prefs",
      JSON.stringify({ v: 2, data: { enabled: ["a"] } }),
    );
    expect(store().get()).toEqual({ enabled: [] });
  });

  it("loads a valid payload and writes changes", () => {
    window.localStorage.setItem(
      "ttyd-test-prefs",
      JSON.stringify({ v: 1, data: { enabled: ["a"] } }),
    );
    const prefs = store();
    expect(prefs.get()).toEqual({ enabled: ["a"] });

    prefs.set({ enabled: ["a", "b"] });
    expect(
      JSON.parse(window.localStorage.getItem("ttyd-test-prefs") ?? ""),
    ).toEqual({ v: 1, data: { enabled: ["a", "b"] } });
    expect(store().get()).toEqual({ enabled: ["a", "b"] });
  });

  it("notifies subscribers and ignores a reference-equal write", () => {
    window.localStorage.clear();
    const prefs = store();
    const listener = vi.fn();
    const unsubscribe = prefs.subscribe(listener);

    const next = { enabled: ["a"] };
    prefs.set(next);
    prefs.set(next);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    prefs.set({ enabled: [] });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps session state when localStorage throws", () => {
    const original = window.localStorage.setItem;
    const setItem = vi
      .spyOn(window.localStorage, "setItem")
      .mockImplementation(() => {
        throw new Error("denied");
      });
    try {
      const prefs = store("ttyd-test-blocked");
      expect(() => prefs.set({ enabled: ["a"] })).not.toThrow();
      expect(prefs.get()).toEqual({ enabled: ["a"] });
    } finally {
      setItem.mockRestore();
      window.localStorage.setItem = original;
    }
  });
});
