import { describe, expect, test } from "vitest";
import { type DerivationInput, deriveKitTokens } from "../themeDerivation";

const INPUT: DerivationInput = {
  variant: "dark",
  surface: {
    background: "#222222",
    foreground: "#ffffff",
    muted: "#1a1a1a",
    mutedForeground: "#cccccc",
    elevated: "#2a2a2a",
    elevatedForeground: "#ffffff",
  },
  primary: { base: "#4c8bf5" },
  interactive: { border: "#333333" },
  status: {
    error: "#f85149",
    warning: "#d29922",
    success: "#3fb950",
    info: "#58a6ff",
  },
};

describe("deriveKitTokens", () => {
  test("publishes the full kit token set without the -- prefix", () => {
    const tokens = deriveKitTokens(INPUT);

    for (const key of [
      "background",
      "foreground",
      "muted",
      "muted-foreground",
      "card",
      "popover",
      "border",
      "input",
      "primary",
      "primary-foreground",
      "secondary",
      "accent",
      "destructive",
      "ring",
      "sidebar",
      "sidebar-primary",
      "primary-base",
      "primary-hover",
      "primary-active",
      "primary-muted",
      "surface-background",
      "surface-elevated",
      "surface-overlay",
      "surface-subtle",
      "interactive-border",
      "interactive-border-focus",
      "interactive-selection",
      "interactive-focus-ring",
      "interactive-cursor",
      "interactive-hover",
      "interactive-active",
      "status-error",
      "status-error-foreground",
      "status-error-background",
      "status-error-border",
      "status-warning",
      "status-success",
      "status-info",
      "primary-text",
      "error-text",
      "warning-text",
      "success-text",
      "info-text",
    ]) {
      expect(tokens, key).toHaveProperty(key);
    }
    // No key carries the `--` prefix the generator strips.
    expect(Object.keys(tokens).every((key) => !key.startsWith("-"))).toBe(true);
  });

  test("passes the surface and status colors through and derives the rest", () => {
    const tokens = deriveKitTokens(INPUT);

    expect(tokens.background).toBe("#222222");
    expect(tokens.foreground).toBe("#ffffff");
    expect(tokens.primary).toBe("#4c8bf5");
    expect(tokens["status-error"]).toBe("#f85149");
    expect(tokens["status-warning"]).toBe("#d29922");
    expect(tokens["status-success"]).toBe("#3fb950");
    expect(tokens["status-info"]).toBe("#58a6ff");
    expect(tokens["interactive-border"]).toBe("#333333");
    // The primary's readable foreground resolves on the primary color itself
    // (black reads better than white on this mid-tone blue).
    expect(tokens["primary-foreground"]).toBe("#000000");
    // Derived primary states are hex; the muted token carries its 50% alpha.
    for (const key of ["primary-hover", "primary-active"]) {
      expect(tokens[key]).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(tokens["primary-muted"]).toBe("#4c8bf580");
  });

  test("emits the nine-step base and surface scales", () => {
    const tokens = deriveKitTokens(INPUT);

    for (let step = 1; step <= 9; step += 1) {
      expect(tokens[`base-${step}`]).toMatch(/^#[0-9a-f]{6}$/i);
      expect(tokens[`surface-${step}`]).toMatch(/^#[0-9a-f]{6}$/i);
    }
    expect(tokens["base-5"]).toBe("#4c8bf5");
  });

  test("defaults overlay and subtle to kit conventions", () => {
    const tokens = deriveKitTokens(INPUT);

    // overlay defaults to 60% black; subtle defaults to the muted surface.
    expect(tokens["surface-overlay"]).toBe("#00000099");
    expect(tokens["surface-subtle"]).toBe("#1a1a1a");
  });

  test("uses an explicit selection color instead of deriving one", () => {
    const tokens = deriveKitTokens({
      ...INPUT,
      interactive: { ...INPUT.interactive, selection: "#123456" },
    });
    expect(tokens["interactive-selection"]).toBe("#123456");
  });
});
