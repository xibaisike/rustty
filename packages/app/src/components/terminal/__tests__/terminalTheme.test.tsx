import { act, cleanup, render } from "@testing-library/react";
import type { ITheme } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
} from "../../../models/ThemeCatalogModel";
import {
  TEST_TWO_VARIANT_THEME,
  testThemeCatalog,
} from "../../../testkit/themeCatalog";
import { setMode, setTheme } from "../../../theme";
import { terminalPaletteFor } from "../../../themeResolution";
import { ThemedTerminal } from "../index";

const h = vi.hoisted(() => {
  class FakeXterm {
    static instances: Array<{
      options: { termOptions: { theme?: ITheme } };
      setTheme: ReturnType<typeof vi.fn>;
      dispose: ReturnType<typeof vi.fn>;
    }> = [];
    options: { termOptions: { theme?: ITheme } };
    setTheme = vi.fn();
    updateTerminalPreferences = vi.fn();
    dispose = vi.fn();
    open = vi.fn();
    connect = vi.fn();
    sendData = vi.fn();
    sendFile = vi.fn();
    setStatusBarCallback = vi.fn();
    setSessionMetadataCallback = vi.fn();
    setNavigatorCallback = vi.fn();
    setFindStateListener = vi.fn();
    refreshToken = vi.fn().mockResolvedValue(undefined);
    constructor(options: { termOptions: { theme?: ITheme } }) {
      this.options = options;
      FakeXterm.instances.push(this as never);
    }
  }
  return { FakeXterm };
});

vi.mock("../xterm", () => ({ Xterm: h.FakeXterm }));

const PROPS = {
  id: "terminal-container",
  wsUrl: "ws://localhost/ws",
  tokenUrl: "/token",
  clientOptions: {
    rendererType: "dom",
    disableLeaveAlert: false,
    disableResizeOverlay: false,
    enableZmodem: false,
    enableTrzsz: false,
    enableSixel: false,
    closeOnDisconnect: false,
    isWindows: false,
    unicodeVersion: "11",
    trzszDragInitTimeout: 300,
    localEcho: true,
    localEchoTimeoutMs: 200,
  },
  termOptions: { fontSize: 13 },
  flowControl: { limit: 1000, highWater: 10, lowWater: 4 },
} as const;

function mockSystemPreference(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      // System preference: light (matches only the query being asked for,
      // never its value).
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
}

// Palettes resolved from the test catalog fixture's variants.
const defaultLight = () =>
  terminalPaletteFor(testThemeCatalog().themes.themes[0].variants.light!);
const catppuccinDark = () =>
  terminalPaletteFor(TEST_TWO_VARIANT_THEME.variants.dark!);
const defaultDark = () =>
  terminalPaletteFor(testThemeCatalog().themes.themes[0].variants.dark!);

beforeEach(() => {
  mockSystemPreference();
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    callback(0);
    return 1;
  });
  window.localStorage.clear();
  h.FakeXterm.instances.length = 0;
  __installThemeCatalogForTests(testThemeCatalog());
  // Reset the store to pristine defaults for each test.
  act(() => {
    setMode("system");
    setTheme("terax-default");
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  __resetThemeCatalogForTests();
  window.localStorage.clear();
});

describe("terminal palette wiring", () => {
  test("mounts with the store-resolved palette", () => {
    render(<ThemedTerminal {...PROPS} />);

    const terminal = h.FakeXterm.instances[0];
    expect(terminal.options.termOptions.theme).toEqual(defaultLight());
  });

  test("a terminal created after a theme change mounts with that theme's palette", () => {
    act(() => {
      setMode("dark");
      setTheme("catppuccin");
    });

    render(<ThemedTerminal {...PROPS} />);

    const terminal = h.FakeXterm.instances[0];
    expect(terminal.options.termOptions.theme).toEqual(catppuccinDark());
    expect(terminal.options.termOptions.theme!.background).toBe("#181825");
  });

  test("a mode or theme change updates the open terminal in place", () => {
    render(<ThemedTerminal {...PROPS} />);
    const terminal = h.FakeXterm.instances[0];
    expect(terminal.setTheme).not.toHaveBeenCalled();

    // Mode flip: same instance, live palette swap.
    act(() => {
      setMode("dark");
    });
    expect(terminal.setTheme).toHaveBeenCalledWith(
      expect.objectContaining(defaultDark()),
    );

    // Theme change without a mode change still swaps the palette.
    act(() => {
      setTheme("catppuccin");
    });
    expect(terminal.setTheme).toHaveBeenLastCalledWith(
      expect.objectContaining(catppuccinDark()),
    );

    // The terminal was updated in place: one construction, no dispose.
    expect(h.FakeXterm.instances).toHaveLength(1);
    expect(terminal.dispose).not.toHaveBeenCalled();
  });
});
