import { afterEach, describe, expect, test, vi } from "vitest";

import {
  DEFAULT_APPEARANCE,
  loadAppearance,
  saveAppearance,
} from "../appearancePersistence";

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("appearance persistence v2", () => {
  test("round-trips an explicit selection", () => {
    saveAppearance({
      mode: "dark",
      theme: "catppuccin",
      iconTheme: "symbols",
      productIconTheme: "icons-carbon",
    });

    expect(loadAppearance()).toEqual({
      mode: "dark",
      theme: "catppuccin",
      iconTheme: "symbols",
      productIconTheme: "icons-carbon",
    });
    // The stored payload carries the v2 shape.
    expect(
      JSON.parse(window.localStorage.getItem("ttyd-appearance")!),
    ).toMatchObject({ v: 2, mode: "dark", theme: "catppuccin" });
  });

  test("an absent key yields defaults without writing storage", () => {
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
    expect(window.localStorage.length).toBe(0);
  });

  test("defaults are fresh objects on every load", () => {
    const first = loadAppearance();
    const second = loadAppearance();
    expect(first).toEqual(second);
    expect(first).not.toBe(second);
  });

  test("unparseable payload recovers to defaults", () => {
    window.localStorage.setItem("ttyd-appearance", "{not json");
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  test("invalid mode recovers to defaults", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({ v: 2, mode: "sepia", theme: "nord" }),
    );
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  test("an unknown payload version recovers to defaults", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({ v: 3, mode: "dark", theme: "nord" }),
    );
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });

  test("unknown string ids load verbatim — the catalog resolves them at render time", () => {
    // The catalog is not loaded when storage is read (design D9 two-phase
    // validation): an id the catalog does not know still loads, and
    // themeResolution falls back for rendering without touching storage.
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 2,
        mode: "dark",
        theme: "user:gone",
        iconTheme: "user:gone-icons",
        productIconTheme: "user:gone-product-icons",
      }),
    );
    expect(loadAppearance()).toEqual({
      mode: "dark",
      theme: "user:gone",
      iconTheme: "user:gone-icons",
      productIconTheme: "user:gone-product-icons",
    });
  });

  test("an older v2 payload without productIconTheme keeps its other selections", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 2,
        mode: "dark",
        theme: "catppuccin",
        iconTheme: "symbols",
      }),
    );
    expect(loadAppearance()).toEqual({
      mode: "dark",
      theme: "catppuccin",
      iconTheme: "symbols",
      productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
    });
  });

  test("a non-string selection degrades only that dimension", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 2,
        mode: "light",
        theme: 42,
        iconTheme: null,
        productIconTheme: false,
      }),
    );
    expect(loadAppearance()).toEqual({
      mode: "light",
      theme: DEFAULT_APPEARANCE.theme,
      iconTheme: DEFAULT_APPEARANCE.iconTheme,
      productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
    });
  });

  test("storage failures degrade to session-only behavior", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("quota");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("quota");
    });

    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
    expect(() =>
      saveAppearance({
        mode: "dark",
        theme: "terax-default",
        iconTheme: DEFAULT_APPEARANCE.iconTheme,
        productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
      }),
    ).not.toThrow();
  });
});

describe("v1 → v2 migration", () => {
  test("a v1 payload migrates family and iconTheme through the alias map", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 1,
        mode: "dark",
        family: "builtin:catppuccin",
        iconTheme: "builtin:simple",
      }),
    );

    expect(loadAppearance()).toEqual({
      mode: "dark",
      theme: "catppuccin",
      iconTheme: "webstorm",
      productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
    });
  });

  test("builtin:default maps to terax-default, builtin:file-types to webstorm", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 1,
        mode: "system",
        family: "builtin:default",
        iconTheme: "builtin:file-types",
      }),
    );

    expect(loadAppearance()).toEqual({
      mode: "system",
      theme: "terax-default",
      iconTheme: "webstorm",
      productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
    });
  });

  test("an old payload without iconTheme keeps mode and migrated family", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({ v: 1, mode: "dark", family: "builtin:nord" }),
    );

    expect(loadAppearance()).toEqual({
      mode: "dark",
      theme: "nord",
      iconTheme: DEFAULT_APPEARANCE.iconTheme,
      productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
    });
  });

  test("a v1 payload with unknown string ids keeps them for render-time resolution", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({ v: 1, mode: "dark", family: "user:gone" }),
    );

    expect(loadAppearance()).toEqual({
      mode: "dark",
      theme: "user:gone",
      iconTheme: DEFAULT_APPEARANCE.iconTheme,
      productIconTheme: DEFAULT_APPEARANCE.productIconTheme,
    });
  });

  test("a v1 payload with an invalid mode recovers to defaults", () => {
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({ v: 1, mode: "sepia", family: "builtin:nord" }),
    );
    expect(loadAppearance()).toEqual(DEFAULT_APPEARANCE);
  });
});
