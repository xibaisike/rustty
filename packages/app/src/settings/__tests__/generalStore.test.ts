import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetGeneralForTests,
  DEFAULT_FONT_FAMILY,
  defaultGeneralPreferences,
  GENERAL_OWNED_KEYS,
  GENERAL_STORAGE_KEY,
  getGeneralPreferences,
  resetGeneralPreferences,
  setGeneralPreference,
  subscribeGeneralPreferences,
} from "../general/store";

/**
 * The store is a module singleton, so each test starts from cleared storage
 * and the documented defaults (the presentation the app shipped with).
 */

function storedPayload(): unknown {
  const raw = window.localStorage.getItem(GENERAL_STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

/** A fresh module instance, so the initial read sees pre-seeded storage. */
async function importFreshStore() {
  vi.resetModules();
  return import("../general/store");
}

beforeEach(() => {
  window.localStorage.clear();
  __resetGeneralForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("general preferences store", () => {
  it("defaults to the shipped presentation", () => {
    expect(getGeneralPreferences()).toEqual({
      cursorStyle: "block",
      cursorBlink: false,
      fontFamily: DEFAULT_FONT_FAMILY,
      fontWeight: "normal",
      fontSize: 13,
      lineHeight: 1.2,
      macOptionIsMeta: true,
    });
  });

  it("the owned-key set matches the store's fields", () => {
    expect([...GENERAL_OWNED_KEYS].sort()).toEqual(
      Object.keys(defaultGeneralPreferences()).sort(),
    );
  });

  it("persists a change under the versioned envelope", () => {
    setGeneralPreference("fontSize", 16);

    expect(getGeneralPreferences().fontSize).toBe(16);
    expect(storedPayload()).toEqual({
      v: 1,
      data: { ...defaultGeneralPreferences(), fontSize: 16 },
    });
  });

  it("reloads stored preferences", async () => {
    window.localStorage.setItem(
      GENERAL_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        data: { ...defaultGeneralPreferences(), cursorStyle: "bar" },
      }),
    );
    const store = await importFreshStore();

    expect(store.getGeneralPreferences().cursorStyle).toBe("bar");
  });

  it("notifies subscribers synchronously and ignores a no-op write", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeGeneralPreferences(listener);

    setGeneralPreference("fontSize", 13); // already the default
    expect(listener).not.toHaveBeenCalled();

    setGeneralPreference("fontSize", 14);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(getGeneralPreferences().fontSize).toBe(14);

    setGeneralPreference("fontSize", 14);
    expect(listener).toHaveBeenCalledTimes(1);

    unsubscribe();
    setGeneralPreference("fontSize", 15);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("resets every value to the documented defaults", () => {
    setGeneralPreference("cursorStyle", "underline");
    setGeneralPreference("fontSize", 20);
    const listener = vi.fn();
    subscribeGeneralPreferences(listener);

    resetGeneralPreferences();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(getGeneralPreferences()).toEqual(defaultGeneralPreferences());
  });

  it("falls back to defaults when the stored payload is unparseable", async () => {
    window.localStorage.setItem(GENERAL_STORAGE_KEY, "{nope");
    const store = await importFreshStore();

    expect(store.getGeneralPreferences()).toEqual(defaultGeneralPreferences());
  });

  it("falls back to defaults on a foreign version", async () => {
    window.localStorage.setItem(
      GENERAL_STORAGE_KEY,
      JSON.stringify({ v: 2, data: defaultGeneralPreferences() }),
    );
    const store = await importFreshStore();

    expect(store.getGeneralPreferences()).toEqual(defaultGeneralPreferences());
  });

  it("falls back per field when an entry fails validation", async () => {
    window.localStorage.setItem(
      GENERAL_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        data: {
          cursorStyle: "hexagon",
          cursorBlink: "yes",
          fontFamily: "   ",
          fontWeight: 1000,
          fontSize: 400,
          lineHeight: 0.2,
          macOptionIsMeta: "true",
        },
      }),
    );
    const store = await importFreshStore();

    expect(store.getGeneralPreferences()).toEqual(defaultGeneralPreferences());
  });

  it("keeps valid fields when a sibling entry is invalid", async () => {
    window.localStorage.setItem(
      GENERAL_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        data: { cursorStyle: "bar", fontSize: "big" },
      }),
    );
    const store = await importFreshStore();

    expect(store.getGeneralPreferences().cursorStyle).toBe("bar");
    expect(store.getGeneralPreferences().fontSize).toBe(13);
  });

  it("accepts the documented ranges and weight forms", async () => {
    window.localStorage.setItem(
      GENERAL_STORAGE_KEY,
      JSON.stringify({
        v: 1,
        data: { fontWeight: 600, fontSize: 72, lineHeight: 3 },
      }),
    );
    const store = await importFreshStore();

    expect(store.getGeneralPreferences().fontWeight).toBe(600);
    expect(store.getGeneralPreferences().fontSize).toBe(72);
    expect(store.getGeneralPreferences().lineHeight).toBe(3);
  });

  it("keeps session state when localStorage throws", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => setGeneralPreference("cursorBlink", true)).not.toThrow();
    expect(getGeneralPreferences().cursorBlink).toBe(true);
  });
});
