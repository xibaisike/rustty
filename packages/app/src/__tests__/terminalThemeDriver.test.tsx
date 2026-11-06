import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
} from "../models/ThemeCatalogModel";
import { testThemeCatalog } from "../testkit/themeCatalog";

function mockSystemPreference(prefersDark: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" && prefersDark,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
}

const published = () =>
  document.documentElement.style.getPropertyValue("--ttyd-term-bg");

/**
 * The palette's background, published on the root for the CSS: the band a
 * fitted grid cannot cover (`xterm-container`) paints with it, so a theme
 * change has to move it. The palettes come from the test catalog fixture.
 */
describe("TerminalThemeDriver", () => {
  beforeEach(async () => {
    mockSystemPreference(false);
    window.localStorage.clear();
    document.documentElement.style.removeProperty("--ttyd-term-bg");
    __installThemeCatalogForTests(testThemeCatalog());
    // Reset the store to known defaults for each test.
    const theme = await import("../theme");
    act(() => {
      theme.setMode("light");
      theme.setTheme("terax-default");
      theme.setIconTheme("webstorm");
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    __resetThemeCatalogForTests();
    document.documentElement.style.removeProperty("--ttyd-term-bg");
    window.localStorage.clear();
  });

  test("publishes the live palette's background on the root", async () => {
    const { TerminalThemeDriver } = await import("../TerminalThemeDriver");

    render(<TerminalThemeDriver />);

    // The default theme's light variant (test catalog).
    expect(published()).toBe("#f8f9fa");
  });

  test("a mode change republishes it", async () => {
    const theme = await import("../theme");
    const { TerminalThemeDriver } = await import("../TerminalThemeDriver");
    render(<TerminalThemeDriver />);
    const light = published();

    act(() => theme.setMode("dark"));

    expect(published()).not.toBe(light);
    expect(published()).toBe("#222222");
  });

  test("a theme change republishes it", async () => {
    const theme = await import("../theme");
    const { TerminalThemeDriver } = await import("../TerminalThemeDriver");
    act(() => theme.setMode("dark"));
    render(<TerminalThemeDriver />);
    const before = published();

    act(() => theme.setTheme("catppuccin"));

    expect(before).toBe("#222222");
    expect(published()).toBe("#181825");
  });

  test("without a catalog the fallback palette publishes, and the stored theme applies when it arrives", async () => {
    const theme = await import("../theme");
    const { TerminalThemeDriver } = await import("../TerminalThemeDriver");
    __resetThemeCatalogForTests();
    act(() => {
      theme.setMode("dark");
      theme.setTheme("dracula");
    });
    render(<TerminalThemeDriver />);

    // No catalog: the legacy resolved default dark palette.
    expect(published()).toBe("#222222");

    // The catalog lands: the stored theme resolves in place.
    act(() => __installThemeCatalogForTests(testThemeCatalog()));
    expect(published()).toBe("#282a36");
  });
});
