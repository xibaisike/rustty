import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __resetLspEnablementForTests,
  getLspEnablement,
  isLspEnabled,
  LSP_ENABLEMENT_STORAGE_KEY,
  resetLspEnablement,
  setLspEnabled,
  subscribeLspEnablement,
} from "../lspEnablement";

/**
 * The store is a module singleton, so each test starts from cleared storage and
 * the documented defaults (no overrides → everything enabled).
 */

function storedPayload(): unknown {
  const raw = window.localStorage.getItem(LSP_ENABLEMENT_STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

/** A fresh module instance, so the initial read sees pre-seeded storage. */
async function importFreshStore() {
  vi.resetModules();
  return import("../lspEnablement");
}

beforeEach(() => {
  window.localStorage.clear();
  __resetLspEnablementForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("lspEnablement", () => {
  it("defaults to enabled with no stored overrides", () => {
    expect(getLspEnablement()).toEqual({});
    expect(isLspEnabled("rust-analyzer")).toBe(true);
    expect(isLspEnabled("never-seen-preset")).toBe(true);
  });

  it("persists an opt-out under the versioned envelope", () => {
    setLspEnabled("rust-analyzer", false);

    expect(isLspEnabled("rust-analyzer")).toBe(false);
    expect(isLspEnabled("pyright")).toBe(true);
    expect(storedPayload()).toEqual({
      v: 1,
      data: { "rust-analyzer": false },
    });
  });

  it("reloads stored overrides and keeps absent ids enabled", async () => {
    window.localStorage.setItem(
      LSP_ENABLEMENT_STORAGE_KEY,
      JSON.stringify({ v: 1, data: { pyright: false, deno: true } }),
    );
    const store = await importFreshStore();

    expect(store.getLspEnablement()).toEqual({ pyright: false, deno: true });
    expect(store.isLspEnabled("pyright")).toBe(false);
    expect(store.isLspEnabled("deno")).toBe(true);
    expect(store.isLspEnabled("rust-analyzer")).toBe(true);
  });

  it("notifies subscribers synchronously and ignores a no-op write", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeLspEnablement(listener);

    // Already enabled by default: setting true changes nothing.
    setLspEnabled("rust-analyzer", true);
    expect(listener).not.toHaveBeenCalled();

    setLspEnabled("rust-analyzer", false);
    // Synchronous: the notification lands before the next statement.
    expect(listener).toHaveBeenCalledTimes(1);
    expect(isLspEnabled("rust-analyzer")).toBe(false);

    // Repeating the same value is a no-op.
    setLspEnabled("rust-analyzer", false);
    expect(listener).toHaveBeenCalledTimes(1);

    // Re-enabling stores an explicit true and notifies.
    setLspEnabled("rust-analyzer", true);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(isLspEnabled("rust-analyzer")).toBe(true);

    unsubscribe();
    setLspEnabled("rust-analyzer", false);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it("resets every override to the enabled default", () => {
    setLspEnabled("rust-analyzer", false);
    setLspEnabled("pyright", false);
    const listener = vi.fn();
    subscribeLspEnablement(listener);

    resetLspEnablement();

    expect(listener).toHaveBeenCalledTimes(1);
    expect(getLspEnablement()).toEqual({});
    expect(isLspEnabled("rust-analyzer")).toBe(true);
    expect(isLspEnabled("pyright")).toBe(true);
    expect(storedPayload()).toEqual({ v: 1, data: {} });
  });

  it("falls back to defaults when the stored payload is unparseable", async () => {
    window.localStorage.setItem(LSP_ENABLEMENT_STORAGE_KEY, "{nope");
    const store = await importFreshStore();

    expect(store.getLspEnablement()).toEqual({});
    expect(store.isLspEnabled("rust-analyzer")).toBe(true);
  });

  it("falls back to defaults on a foreign version", async () => {
    window.localStorage.setItem(
      LSP_ENABLEMENT_STORAGE_KEY,
      JSON.stringify({ v: 2, data: { "rust-analyzer": false } }),
    );
    const store = await importFreshStore();

    expect(store.getLspEnablement()).toEqual({});
    expect(store.isLspEnabled("rust-analyzer")).toBe(true);
  });

  it("falls back to defaults when the payload shape is corrupt", async () => {
    const corruptPayloads = [
      JSON.stringify({ v: 1, data: null }),
      JSON.stringify({ v: 1, data: ["rust-analyzer"] }),
      JSON.stringify({ v: 1, data: { "rust-analyzer": "no" } }),
      JSON.stringify({ v: 1, data: { "": false } }),
      JSON.stringify({ v: 1 }),
    ];
    for (const raw of corruptPayloads) {
      window.localStorage.setItem(LSP_ENABLEMENT_STORAGE_KEY, raw);
      const store = await importFreshStore();
      expect(store.getLspEnablement()).toEqual({});
      expect(store.isLspEnabled("rust-analyzer")).toBe(true);
    }
  });

  it("keeps session state when localStorage throws", () => {
    vi.spyOn(window.localStorage, "setItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(() => setLspEnabled("rust-analyzer", false)).not.toThrow();
    expect(isLspEnabled("rust-analyzer")).toBe(false);
  });
});
