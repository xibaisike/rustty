import { afterEach, describe, expect, test, vi } from "vitest";

import { testThemeCatalog } from "../testkit/themeCatalog";

let prefersDark = false;
let changeHandlers: Array<(event: { matches: boolean }) => void> = [];

function mockSystemPreference(): void {
  changeHandlers = [];
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" && prefersDark,
      addEventListener: (
        _kind: string,
        handler: (event: { matches: boolean }) => void,
      ) => {
        changeHandlers.push(handler);
      },
      removeEventListener: () => {},
    })),
  });
}

/** Simulates the OS color-scheme preference changing mid-session. */
function flipSystemPreference(dark: boolean): void {
  prefersDark = dark;
  for (const handler of [...changeHandlers]) handler({ matches: dark });
}

function storedAppearance(): unknown {
  try {
    return JSON.parse(window.localStorage.getItem("ttyd-appearance") ?? "null");
  } catch {
    return "unparseable";
  }
}

/** Imports the store and the catalog model from one fresh module graph. */
async function importStore({ withCatalog = true } = {}) {
  const model = await import("../models/ThemeCatalogModel");
  model.__resetThemeCatalogForTests();
  const theme = await import("../theme");
  if (withCatalog) model.__installThemeCatalogForTests(testThemeCatalog());
  return { theme, model };
}

afterEach(() => {
  vi.resetModules();
  window.localStorage.clear();
});

describe("appearance mode", () => {
  test("uses the system light preference on startup", async () => {
    prefersDark = false;
    mockSystemPreference();

    const { theme } = await importStore();

    expect(theme.getTheme()).toBe("light");
  });

  test("uses the system dark preference on startup", async () => {
    prefersDark = true;
    mockSystemPreference();

    const { theme } = await importStore();

    expect(theme.getTheme()).toBe("dark");
  });

  test("explicit mode overrides the system preference", async () => {
    prefersDark = true;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setMode("light");
    expect(theme.getTheme()).toBe("light");
  });

  test("system mode follows a live OS change without writing storage", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    flipSystemPreference(true);
    expect(theme.getTheme()).toBe("dark");
    flipSystemPreference(false);
    expect(theme.getTheme()).toBe("light");
    // No explicit change was made: nothing persisted.
    expect(window.localStorage.length).toBe(0);
  });

  test("explicit mode ignores a live OS change", async () => {
    prefersDark = true;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setMode("dark");
    flipSystemPreference(false);
    expect(theme.getTheme()).toBe("dark");
  });
});

describe("appearance persistence", () => {
  test("an explicit mode survives a restart instead of the system preference", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setMode("dark");
    expect(theme.getTheme()).toBe("dark");
    expect(storedAppearance()).toMatchObject({ v: 2, mode: "dark" });

    vi.resetModules();
    const restarted = await importStore();
    expect(restarted.theme.getTheme()).toBe("dark");
  });

  test("toggle from system pins and persists the opposite explicit mode", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();
    expect(theme.getAppearance().mode).toBe("system");

    theme.toggleMode();
    expect(theme.getTheme()).toBe("dark");
    expect(storedAppearance()).toMatchObject({ mode: "dark" });

    vi.resetModules();
    const restarted = await importStore();
    expect(restarted.theme.getTheme()).toBe("dark");
    expect(restarted.theme.getAppearance().mode).toBe("dark");
  });

  test("the selected theme survives a restart and resolves its palette", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setTheme("catppuccin");
    // Light appearance (system preference), so the theme's light variant.
    expect(theme.getTerminalTheme().background).toBe("#eff1f5");

    vi.resetModules();
    const restarted = await importStore();
    expect(restarted.theme.getAppearance().theme).toBe("catppuccin");
    expect(restarted.theme.getTerminalTheme().background).toBe("#eff1f5");
  });

  test("a stored selection applies when the catalog arrives after boot", async () => {
    prefersDark = false;
    mockSystemPreference();
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 2,
        mode: "light",
        theme: "catppuccin",
        iconTheme: "symbols",
      }),
    );
    // Boot before the catalog has loaded: the terminal renders the fallback.
    const { theme, model } = await importStore({ withCatalog: false });
    expect(theme.getTerminalTheme().background).toBe("#f8f9fa");

    model.__installThemeCatalogForTests(testThemeCatalog());

    // …and the stored theme resolves in place once the catalog lands.
    expect(theme.getTerminalTheme().background).toBe("#eff1f5");
  });

  test("getTerminalTheme keeps accepting an explicit variant argument", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setTheme("catppuccin");
    expect(theme.getTerminalTheme("light").background).toBe("#eff1f5");
    expect(theme.getTerminalTheme("dark").background).toBe("#181825");
  });

  test("a dark-only theme falls back to the default theme in light mode", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setTheme("dracula");
    expect(theme.getTerminalTheme("dark").background).toBe("#282a36");
    // Never a mix: light mode renders the default theme's light palette.
    expect(theme.getTerminalTheme("light").background).toBe("#f8f9fa");
    expect(theme.getTerminalTheme().background).toBe("#f8f9fa");
  });

  test("the palette snapshot keeps its identity until the appearance changes", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme, model } = await importStore();

    // `useSyncExternalStore` compares snapshots with Object.is: a new object on
    // every read would re-render its consumers forever.
    const palette = theme.getTerminalTheme();
    expect(theme.getTerminalTheme()).toBe(palette);

    theme.setTheme("catppuccin");
    expect(theme.getTerminalTheme()).not.toBe(palette);
    expect(theme.getTerminalTheme()).toBe(theme.getTerminalTheme());

    theme.setMode("light");
    expect(theme.getTerminalTheme()).toBe(theme.getTerminalTheme());

    // A catalog reload replaces the resolution basis, hence the palette.
    const beforeReload = theme.getTerminalTheme();
    model.__installThemeCatalogForTests(testThemeCatalog());
    expect(theme.getTerminalTheme()).not.toBe(beforeReload);
    expect(theme.getTerminalTheme()).toBe(theme.getTerminalTheme());
  });

  test("corrupted storage recovers to defaults", async () => {
    prefersDark = true;
    mockSystemPreference();
    window.localStorage.setItem("ttyd-appearance", "{not json");
    const { theme } = await importStore();

    expect(theme.getAppearance()).toEqual({
      mode: "system",
      theme: "terax-default",
      iconTheme: "webstorm",
    });
    expect(theme.getTheme()).toBe("dark");

    // Valid changes afterwards persist normally.
    theme.setTheme("dracula");
    expect(storedAppearance()).toMatchObject({ theme: "dracula" });
  });

  test("an unknown stored theme id renders the default but stays in storage", async () => {
    prefersDark = false;
    mockSystemPreference();
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({ v: 2, mode: "light", theme: "user:gone" }),
    );
    const { theme } = await importStore();

    // Two-phase validation (design D9): the raw id loads verbatim and the
    // render-time resolution falls back to the default theme.
    expect(theme.getAppearance().theme).toBe("user:gone");
    expect(theme.getTerminalTheme().background).toBe("#f8f9fa");
  });
});

describe("icon theme selection", () => {
  test("defaults to the catalog's default icon theme", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    expect(theme.getAppearance().iconTheme).toBe("webstorm");
  });

  test("setIconTheme applies and persists, surviving a restart", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setIconTheme("symbols");
    expect(theme.getAppearance().iconTheme).toBe("symbols");
    expect(storedAppearance()).toMatchObject({ iconTheme: "symbols" });

    vi.resetModules();
    const restarted = await importStore();
    expect(restarted.theme.getAppearance().iconTheme).toBe("symbols");
  });

  test("setIconTheme keeps mode and theme intact", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    theme.setMode("dark");
    theme.setTheme("dracula");
    theme.setIconTheme("symbols");
    expect(theme.getAppearance()).toEqual({
      mode: "dark",
      theme: "dracula",
      iconTheme: "symbols",
    });
  });

  test("an unknown stored id renders the default and is overwritten on save", async () => {
    prefersDark = false;
    mockSystemPreference();
    window.localStorage.setItem(
      "ttyd-appearance",
      JSON.stringify({
        v: 2,
        mode: "dark",
        theme: "dracula",
        iconTheme: "user:gone",
      }),
    );
    const { theme } = await importStore();

    // The raw id loads (the catalog may legitimately know it later) and the
    // other dimensions are untouched.
    expect(theme.getAppearance()).toEqual({
      mode: "dark",
      theme: "dracula",
      iconTheme: "user:gone",
    });

    // The next explicit choice overwrites storage with a valid id.
    theme.setIconTheme("symbols");
    expect(storedAppearance()).toMatchObject({
      mode: "dark",
      theme: "dracula",
      iconTheme: "symbols",
    });
  });

  test("the appearance snapshot keeps its identity until a value changes", async () => {
    prefersDark = false;
    mockSystemPreference();
    const { theme } = await importStore();

    // `useSyncExternalStore` compares snapshots with Object.is.
    const snapshot = theme.getAppearance();
    expect(theme.getAppearance()).toBe(snapshot);
    // A no-op set (same id) does not replace the snapshot.
    theme.setIconTheme("webstorm");
    expect(theme.getAppearance()).toBe(snapshot);
    // A real change replaces it, then it is stable again.
    theme.setIconTheme("symbols");
    expect(theme.getAppearance()).not.toBe(snapshot);
    expect(theme.getAppearance()).toBe(theme.getAppearance());
  });
});
