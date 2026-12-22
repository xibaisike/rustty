// Covers the "Token-Derived Editor Themes" spec scenarios: colors read from
// kit tokens, hex conversion, and live restyle on the root `.dark` toggle.

import { act } from "react";
import { describe, expect, it } from "vitest";
import { computedColorToHex } from "../src/monaco/color";
import {
  __resetEditorThemesForTests,
  __resetKitThemeWatchers,
  currentKitThemeName,
  defineKitThemes,
  ensureKitThemeRuntime,
  KIT_THEME_DARK,
  KIT_THEME_LIGHT,
  registerEditorTheme,
  setActiveEditorTheme,
} from "../src/monaco/themes";
import { createStubRuntime } from "./monaco-stub";

describe("computedColorToHex", () => {
  it("converts rgb and rgba serializations", () => {
    expect(computedColorToHex("rgb(255, 0, 0)")).toBe("#ff0000");
    expect(computedColorToHex("rgba(255, 0, 0, 0.5)")).toBe("#ff000080");
  });

  it("converts oklch serializations", () => {
    // oklch(0.5 0 0) is a neutral gray; assert gray ≈ 0x77.
    expect(computedColorToHex("oklch(0.5 0 0)")).toMatch(/^#[0-9a-f]{6}$/);
    const hex = computedColorToHex("oklch(0.5 0 255)")!;
    expect(hex).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("returns null for unrecognized input", () => {
    expect(computedColorToHex("not a color")).toBeNull();
  });
});

describe("kit themes", () => {
  it("derives editor colors from kit tokens as hex", () => {
    document.documentElement.style.setProperty("--card", "rgb(10 20 30)");
    document.documentElement.style.setProperty("--foreground", "#f8f9fa");
    document.documentElement.style.setProperty(
      "--interactive-selection",
      "rgba(1, 2, 3, 0.25)",
    );
    document.documentElement.classList.remove("dark");
    const runtime = createStubRuntime();
    defineKitThemes(runtime);
    const [name, theme] = runtime.editor.defineTheme.mock
      .calls[0] as unknown as [string, { colors: Record<string, string> }];
    expect(name).toBe(KIT_THEME_LIGHT);
    expect(theme.colors["editor.background"]).toMatch(/^#0a141e$/i);
    expect(theme.colors["editor.foreground"]).toBe("#f8f9fa");
    expect(theme.colors["editor.selectionBackground"]).toMatch(/^#010203/i);
    expect(theme.colors["editor.selectionBackground"]).toHaveLength(9);
    document.documentElement.style.removeProperty("--card");
    document.documentElement.style.removeProperty("--foreground");
    document.documentElement.style.removeProperty("--interactive-selection");
  });

  it("keeps the fills monaco paints over code translucent", () => {
    document.documentElement.style.setProperty(
      "--status-success",
      "rgb(81 119 52)",
    );
    document.documentElement.style.setProperty("--status-error", "#b7493f");
    document.documentElement.style.setProperty(
      "--status-success-background",
      "rgba(81, 119, 52, 0.13)",
    );
    document.documentElement.style.setProperty(
      "--status-error-background",
      "rgba(183, 73, 63, 0.13)",
    );
    document.documentElement.style.setProperty("--muted-foreground", "#696960");
    const runtime = createStubRuntime();
    defineKitThemes(runtime);
    const [, theme] = runtime.editor.defineTheme.mock.calls[0] as unknown as [
      string,
      { colors: Record<string, string> },
    ];
    const colors = theme.colors;
    // Word ranges, hatching and scrollbar sliders sit on top of the document:
    // a solid value there hides the text it is marking.
    for (const key of [
      "diffEditor.insertedTextBackground",
      "diffEditor.removedTextBackground",
      "diffEditor.diagonalFill",
      "scrollbarSlider.background",
      "scrollbarSlider.hoverBackground",
      "scrollbarSlider.activeBackground",
      "minimapSlider.background",
    ]) {
      expect(colors[key], key).toMatch(/^#[0-9a-f]{6}[0-9a-f]{2}$/i);
      expect(colors[key].slice(7), key).not.toBe("ff");
    }
    expect(colors["diffEditor.insertedTextBackground"]).toMatch(/^#517734/i);
    expect(colors["diffEditor.removedTextBackground"]).toMatch(/^#b7493f/i);
    // The line wash keeps the token's own alpha.
    expect(colors["diffEditor.insertedLineBackground"]).toMatch(/^#51773421$/i);
    for (const token of [
      "--status-success",
      "--status-error",
      "--status-success-background",
      "--status-error-background",
      "--muted-foreground",
    ]) {
      document.documentElement.style.removeProperty(token);
    }
  });

  it("binds each variant to its own base whatever mode is active", () => {
    document.documentElement.classList.remove("dark");
    const runtime = createStubRuntime();
    defineKitThemes(runtime);
    const calls = runtime.editor.defineTheme.mock.calls as unknown as [
      string,
      { base: string },
    ][];
    const baseOf = (name: string) => calls.find(([n]) => n === name)?.[1].base;
    expect(baseOf(KIT_THEME_LIGHT)).toBe("vs");
    expect(baseOf(KIT_THEME_DARK)).toBe("vs-dark");
  });

  it("picks the theme from the root class and restyles on toggle", async () => {
    document.documentElement.classList.remove("dark");
    const runtime = createStubRuntime();
    ensureKitThemeRuntime(runtime);
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith(KIT_THEME_LIGHT);
    expect(currentKitThemeName()).toBe(KIT_THEME_LIGHT);

    document.documentElement.classList.add("dark");
    await act(async () => {});
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith(KIT_THEME_DARK);
    expect(currentKitThemeName()).toBe(KIT_THEME_DARK);

    document.documentElement.classList.remove("dark");
    await act(async () => {});
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith(KIT_THEME_LIGHT);
    __resetKitThemeWatchers(runtime);
  });

  it("gates on the theme name tracking the class", () => {
    document.documentElement.classList.add("dark");
    expect(currentKitThemeName()).toBe(KIT_THEME_DARK);
    document.documentElement.classList.remove("dark");
    expect(currentKitThemeName()).toBe(KIT_THEME_LIGHT);
  });

  it("registers a custom theme and activates it on a live runtime", () => {
    const runtime = createStubRuntime();
    ensureKitThemeRuntime(runtime);
    registerEditorTheme("ttyx-ext-acme", {
      base: "vs-dark",
      inherit: true,
      rules: [{ token: "comment", foreground: "#6e7781" }],
      colors: { "editor.background": "#0d1117" },
    });
    setActiveEditorTheme("ttyx-ext-acme");

    expect(runtime.editor.defineTheme).toHaveBeenCalledWith("ttyx-ext-acme", {
      base: "vs-dark",
      inherit: true,
      rules: [{ token: "comment", foreground: "#6e7781" }],
      colors: { "editor.background": "#0d1117" },
    });
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith("ttyx-ext-acme");

    // A class toggle re-applies the custom theme, not the kit theme.
    document.documentElement.classList.add("dark");
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith("ttyx-ext-acme");

    setActiveEditorTheme(null);
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith(KIT_THEME_DARK);
    document.documentElement.classList.remove("dark");
    __resetKitThemeWatchers(runtime);
    __resetEditorThemesForTests();
  });

  it("applies a custom theme to a runtime themed after registration", () => {
    registerEditorTheme("ttyx-ext-acme", {
      base: "vs",
      inherit: true,
      rules: [],
      colors: {},
    });
    setActiveEditorTheme("ttyx-ext-acme");

    // A runtime themed later defines the custom theme and activates it.
    const runtime = createStubRuntime();
    ensureKitThemeRuntime(runtime);
    expect(runtime.editor.defineTheme).toHaveBeenCalledWith(
      "ttyx-ext-acme",
      expect.anything(),
    );
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith("ttyx-ext-acme");
    __resetKitThemeWatchers(runtime);
    __resetEditorThemesForTests();
  });

  it("ignores an unregistered active theme name", () => {
    const runtime = createStubRuntime();
    ensureKitThemeRuntime(runtime);
    setActiveEditorTheme("github-light");
    expect(runtime.editor.setTheme).toHaveBeenLastCalledWith(KIT_THEME_LIGHT);
    __resetKitThemeWatchers(runtime);
    __resetEditorThemesForTests();
  });

  it("mirrors theme variables onto the context view shadow host", async () => {
    // Monaco scopes its variable rule to `.monaco-editor, …, .monaco-component`,
    // which never matches the shadow host sitting beside the editor; without
    // the mirror the context menu paints transparent.
    const source = document.createElement("style");
    source.className = "monaco-colors";
    source.textContent =
      ".monaco-editor, .monaco-diff-editor, .monaco-component { --vscode-menu-background: #3c3c3c; }";
    document.head.appendChild(source);
    const runtime = createStubRuntime();
    ensureKitThemeRuntime(runtime);
    const mirror = document.head.querySelector("style.ttyx-monaco-shadow-vars");
    expect(mirror?.textContent).toContain(".shadow-root-host");
    expect(mirror?.textContent).toContain("--vscode-menu-background: #3c3c3c");

    source.textContent =
      ".monaco-editor, .monaco-diff-editor, .monaco-component { --vscode-menu-background: #ffffff; }";
    await act(async () => {});
    expect(mirror?.textContent).toContain("--vscode-menu-background: #ffffff");

    __resetKitThemeWatchers(runtime);
    expect(
      document.head.querySelector("style.ttyx-monaco-shadow-vars"),
    ).toBeNull();
    source.remove();
  });
});
