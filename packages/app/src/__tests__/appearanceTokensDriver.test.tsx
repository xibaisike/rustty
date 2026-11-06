import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { AppearanceTokensDriver } from "../AppearanceTokensDriver";
import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
} from "../models/ThemeCatalogModel";
import { testThemeCatalog } from "../testkit/themeCatalog";
import { setMode, setTheme } from "../theme";

/**
 * The driver publishes the resolved variant's tokens as root inline custom
 * properties, and unpublishes them for the default (inherited) theme so the
 * kit's static blocks stay authoritative.
 */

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

const published = (name: string) =>
  document.documentElement.style.getPropertyValue(name);

describe("AppearanceTokensDriver", () => {
  beforeEach(() => {
    mockSystemPreference(false);
    window.localStorage.clear();
    __installThemeCatalogForTests(testThemeCatalog());
    act(() => {
      setMode("light");
      setTheme("terax-default");
    });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    __resetThemeCatalogForTests();
    window.localStorage.clear();
    document.documentElement.classList.remove("oc-theme-switching");
    document.documentElement.style.removeProperty("--background");
    document.documentElement.style.removeProperty("--foreground");
  });

  test("publishes every token of a non-default theme's resolved variant", () => {
    act(() => {
      setMode("dark");
      setTheme("catppuccin");
    });
    render(<AppearanceTokensDriver />);

    expect(published("--background")).toBe("#181825");
    expect(published("--foreground")).toBe("#cdd6f4");
  });

  test("publishes nothing for the default theme, and removes a previous theme's tokens", () => {
    act(() => setTheme("catppuccin"));
    render(<AppearanceTokensDriver />);
    expect(published("--background")).toBe("#eff1f5");

    act(() => setTheme("terax-default"));

    // Exactly the published properties are removed; the kit's static blocks
    // are authoritative again (jsdom has no stylesheet, so they read empty).
    expect(published("--background")).toBe("");
    expect(published("--foreground")).toBe("");
  });

  test("a mode flip swaps the published token set", () => {
    act(() => setTheme("catppuccin"));
    render(<AppearanceTokensDriver />);
    expect(published("--background")).toBe("#eff1f5");
    expect(published("--foreground")).toBe("#4c4f69");

    act(() => setMode("dark"));

    expect(published("--background")).toBe("#181825");
    expect(published("--foreground")).toBe("#cdd6f4");
  });

  test("a dark-only theme in light mode publishes nothing (default chrome)", () => {
    act(() => {
      setTheme("dracula");
    });
    render(<AppearanceTokensDriver />);

    // dracula has no light variant: the default theme's light variant is
    // inherited, so no inline overrides.
    expect(published("--background")).toBe("");

    act(() => setMode("dark"));
    expect(published("--background")).toBe("#282a36");
  });

  test("publishes nothing while the catalog is unavailable", () => {
    __resetThemeCatalogForTests();
    act(() => setTheme("catppuccin"));
    render(<AppearanceTokensDriver />);

    expect(published("--background")).toBe("");

    // The catalog arriving mid-session applies the stored theme in place.
    act(() => __installThemeCatalogForTests(testThemeCatalog()));
    expect(published("--background")).toBe("#eff1f5");
  });
});
