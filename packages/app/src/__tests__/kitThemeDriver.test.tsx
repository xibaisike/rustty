import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

function mockSystemPreference(prefersDark: boolean): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query === "(prefers-color-scheme: dark)" && prefersDark,
    })),
  });
}

describe("KitThemeDriver", () => {
  let startingTheme: "light" | "dark";
  let rafCallbacks: FrameRequestCallback[];

  beforeEach(async () => {
    mockSystemPreference(false);
    // The appearance store persists explicit selections; each test needs a
    // clean slate so a fresh import follows the (mocked) system preference.
    window.localStorage.clear();
    const theme = await import("../theme");
    startingTheme = theme.getTheme();
    rafCallbacks = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      rafCallbacks.push(cb);
      return rafCallbacks.length;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    const theme = await import("../theme");
    if (theme.getTheme() !== startingTheme) theme.setMode(startingTheme);
    document.documentElement.classList.remove("dark", "oc-theme-switching");
  });

  test("applies the light theme as the absence of the kit dark class", async () => {
    const { getTheme } = await import("../theme");
    const { KitThemeDriver } = await import("../KitThemeDriver");
    expect(getTheme()).toBe("light");

    render(<KitThemeDriver />);

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(
      document.documentElement.classList.contains("oc-theme-switching"),
    ).toBe(false);
  });

  test("applies the dark theme as the kit dark class on mount", async () => {
    mockSystemPreference(true);
    vi.resetModules();
    const theme = await import("../theme");
    const { KitThemeDriver } = await import("../KitThemeDriver");
    expect(theme.getTheme()).toBe("dark");

    render(<KitThemeDriver />);

    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });

  test("toggling the theme flips the dark class behind the transition guard", async () => {
    const theme = await import("../theme");
    const { KitThemeDriver } = await import("../KitThemeDriver");
    render(<KitThemeDriver />);

    act(() => theme.toggleTheme());

    // Swap in progress: the class flipped and the guard suppresses the
    // kit's cross-fade until the next frame.
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(
      document.documentElement.classList.contains("oc-theme-switching"),
    ).toBe(true);

    // Next frame: the guard lifts.
    act(() => {
      rafCallbacks.forEach((cb) => cb(0));
    });
    expect(
      document.documentElement.classList.contains("oc-theme-switching"),
    ).toBe(false);
  });

  test("toggling back and forth quickly keeps the guard until the last frame", async () => {
    const theme = await import("../theme");
    const { KitThemeDriver } = await import("../KitThemeDriver");
    render(<KitThemeDriver />);

    act(() => theme.toggleTheme());
    act(() => theme.toggleTheme());

    expect(document.documentElement.classList.contains("dark")).toBe(false);
    // The first frame callback was cancelled by the second swap; the guard
    // must still be present because the second swap scheduled a new frame.
    expect(
      document.documentElement.classList.contains("oc-theme-switching"),
    ).toBe(true);

    act(() => {
      rafCallbacks.forEach((cb) => cb(0));
    });
    expect(
      document.documentElement.classList.contains("oc-theme-switching"),
    ).toBe(false);
  });
});
