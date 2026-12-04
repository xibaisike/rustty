// Token contract (openspec/changes/add-ui-kit/specs/ui-kit/spec.md:
// "Theme Token System"): light/dark sets exist, semantic layers are present
// in both, and nothing outside the generated token block hardcodes hex.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(__dirname, "..");
const generated = readFileSync(
  join(root, "src/styles/tokens.generated.css"),
  "utf8",
);
const tokensCss = readFileSync(join(root, "src/styles/tokens.css"), "utf8");

function block(css: string, selector: string): string {
  const start = css.indexOf(selector);
  if (start === -1) return "";
  const open = css.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === "{") depth++;
    if (css[i] === "}") {
      depth--;
      if (depth === 0) return css.slice(open, i + 1);
    }
  }
  return "";
}

const REQUIRED_TOKENS = [
  "--background",
  "--foreground",
  "--muted",
  "--muted-foreground",
  "--card",
  "--popover",
  "--border",
  "--input",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--accent",
  "--destructive",
  "--ring",
  "--primary-base",
  "--primary-text",
  "--surface-background",
  "--surface-foreground",
  "--surface-muted",
  "--surface-muted-foreground",
  "--surface-elevated",
  "--surface-elevated-foreground",
  "--interactive-hover",
  "--interactive-active",
  "--interactive-selection",
  "--interactive-selection-foreground",
  "--interactive-border",
  "--interactive-border-hover",
  "--interactive-border-focus",
  "--interactive-focus-ring",
  "--status-error",
  "--status-warning",
  "--status-success",
  "--status-info",
  "--error-text",
  "--info-text",
  "--success-text",
  "--warning-text",
];

const COLOR_VALUE =
  /^(#[\da-f]{3,8}|rgba?\(|oklch\(|oklab\(|color\(|color-mix\()/i;

type Rgba = { r: number; g: number; b: number; a: number };

function rgba(value: string): Rgba {
  const hex = /^#([\da-f]{6}|[\da-f]{8})$/i.exec(value.trim())?.[1];
  if (hex === undefined) throw new Error(`not a hex color: ${value}`);
  return {
    r: parseInt(hex.slice(0, 2), 16),
    g: parseInt(hex.slice(2, 4), 16),
    b: parseInt(hex.slice(4, 6), 16),
    a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) / 255 : 1,
  };
}

function over(front: Rgba, back: Rgba): Rgba {
  return {
    r: front.r * front.a + back.r * (1 - front.a),
    g: front.g * front.a + back.g * (1 - front.a),
    b: front.b * front.a + back.b * (1 - front.a),
    a: 1,
  };
}

function luminance({ r, g, b }: Rgba): number {
  const linear = (v: number) =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  return linear(r) * 0.2126 + linear(g) * 0.7152 + linear(b) * 0.0722;
}

function ratio(a: Rgba, b: Rgba): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe("theme token system", () => {
  it("defines the full semantic set in the light block", () => {
    const light = block(generated, ":root");
    expect(light).not.toBe("");
    for (const token of REQUIRED_TOKENS) {
      const match = light.match(new RegExp(`${token}:\\s*([^;]+);`));
      expect(match, `${token} present in :root`).toBeTruthy();
      expect(match![1].trim(), `${token} is a color`).toMatch(COLOR_VALUE);
    }
  });

  it("defines the full semantic set in the dark block", () => {
    const dark = block(generated, ".dark");
    expect(dark).not.toBe("");
    for (const token of REQUIRED_TOKENS) {
      const match = dark.match(new RegExp(`${token}:\\s*([^;]+);`));
      expect(match, `${token} present in .dark`).toBeTruthy();
      expect(match![1].trim(), `${token} is a color`).toMatch(COLOR_VALUE);
    }
  });

  it("light and dark themes differ (real theme pair)", () => {
    const light = block(generated, ":root");
    const dark = block(generated, ".dark");
    const pick = (css: string, k: string) =>
      css.match(new RegExp(`${k}:\\s*([^;]+);`))?.[1].trim();
    expect(pick(light, "--background")).not.toBe(pick(dark, "--background"));
    expect(pick(light, "--primary-base")).not.toBe(
      pick(dark, "--primary-base"),
    );
  });

  it("carries the elevation and glass system in tokens.css", () => {
    for (const needle of [
      "--oc-glass-blur",
      ".oc-raised",
      ".oc-raised-button",
      ".oc-glass-popover",
      ".oc-glass-tooltip",
      "--oc-shadow-raised",
      "--oc-safe-area-top",
    ]) {
      expect(tokensCss, needle).toContain(needle);
    }
  });

  it("keeps interactive states derived, not hardcoded (color-mix present)", () => {
    expect(tokensCss).toMatch(/color-mix\(in srgb, var\(--foreground\)/);
  });

  it("keeps the dark state fills clear of the surface ladder", () => {
    // --background sits at L* 4.5 and --card at 8.9, so the upstream white
    // 6% / 10% fills (1.14 / 1.29:1) read as another surface step and its
    // border (1.15:1) nearly vanishes. The kit lifts all three; guard that a
    // regen from the presets cannot collapse them back.
    const dark = block(generated, ".dark");
    const pick = (token: string): Rgba => {
      const match = dark.match(new RegExp(`\\n\\s*${token}:\\s*([^;]+);`));
      if (!match) throw new Error(`missing ${token} in .dark`);
      return rgba(match[1]);
    };
    const background = pick("--background");
    const card = pick("--card");
    const border = ratio(
      over(pick("--interactive-border"), background),
      background,
    );
    // The border edge must also part from --card, where it usually sits.
    const borderOnCard = ratio(over(pick("--interactive-border"), card), card);
    const hover = ratio(
      over(pick("--interactive-hover"), background),
      background,
    );
    const active = ratio(
      over(pick("--interactive-active"), background),
      background,
    );
    expect(border).toBeGreaterThanOrEqual(1.6);
    expect(borderOnCard).toBeGreaterThanOrEqual(1.5);
    expect(hover).toBeGreaterThanOrEqual(1.25);
    expect(active).toBeGreaterThanOrEqual(1.45);
    expect(active).toBeGreaterThan(hover);
  });

  for (const selector of [":root", ".dark"]) {
    it(`keeps text and focus readable across ${selector} surfaces`, () => {
      const theme = block(generated, selector);
      const pick = (token: string) => {
        const match = theme.match(new RegExp(`\\n\\s*${token}:\\s*([^;]+);`));
        if (!match) throw new Error(`missing ${token} in ${selector}`);
        return rgba(match[1]);
      };
      for (const surface of ["--background", "--card", "--muted"]) {
        const background = pick(surface);
        for (const foreground of ["--foreground", "--muted-foreground"]) {
          expect(
            ratio(over(pick(foreground), background), background),
            `${foreground} on ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
        expect(
          ratio(over(pick("--interactive-focus-ring"), background), background),
          `focus on ${surface}`,
        ).toBeGreaterThanOrEqual(3);
        const selection = over(pick("--interactive-selection"), background);
        expect(
          ratio(
            over(pick("--interactive-selection-foreground"), selection),
            selection,
          ),
          `selection on ${surface}`,
        ).toBeGreaterThanOrEqual(4.5);
        for (const [seed, text, tint] of [
          [
            "--primary-base",
            "--primary-text",
            selector === ".dark" ? 0.3 : 0.22,
          ],
          ["--status-error", "--error-text", selector === ".dark" ? 0.2 : 0.16],
          ["--status-info", "--info-text", 0.15],
        ] as const) {
          const tinted = over({ ...pick(seed), a: tint }, background);
          expect(
            ratio(over(pick(text), tinted), tinted),
            `${text} on tinted ${surface}`,
          ).toBeGreaterThanOrEqual(4.5);
        }
      }
      for (const family of [
        "primary",
        "status-error",
        "status-warning",
        "status-success",
        "status-info",
      ]) {
        expect(
          ratio(pick(`--${family}-foreground`), pick(`--${family}`)),
          `${family} label`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    });
  }

  it("shows keyboard focus instead of globally suppressing it", () => {
    expect(tokensCss).toContain(
      "outline: 2px solid var(--interactive-focus-ring) !important",
    );
    expect(tokensCss).not.toContain("--tw-ring-color: transparent");
    expect(tokensCss).toContain("--oc-field-edge-width: 2px");
    expect(tokensCss).toContain("--oc-raised-edge: var(--status-error)");
  });

  it("limits button movement to enabled controls and respects reduced motion", () => {
    expect(tokensCss).toContain("(hover: hover) and (pointer: fine)");
    expect(tokensCss).toMatch(
      /:not\(\s*:disabled,\s*\[aria-disabled="true"\],\s*\[role="tab"\]\s*\):hover/,
    );
    expect(tokensCss).toContain("translate: 0 -1px");
    expect(tokensCss).toContain("translate: 0 1px");
    expect(tokensCss).toContain("scale: 0.985");
    const reduced = block(tokensCss, "@media (prefers-reduced-motion: reduce)");
    expect(reduced).toContain("translate: none");
    expect(reduced).toContain("scale: none");
    expect(reduced).toContain("transition: none");
  });

  it("has no hardcoded hex colors outside the generated token blocks", () => {
    const skip = new Set(["tokens.generated.css"]);
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (entry === "themes" || entry === "node_modules") continue;
        if (statSync(full).isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|tsx|css)$/.test(entry) || skip.has(entry)) continue;
        const content = readFileSync(full, "utf8");
        // Strip block comments before scanning.
        const code = content.replace(/\/\*[\s\S]*?\*\//g, "");
        const hit = code.match(/#[0-9a-fA-F]{3,8}\b/);
        if (hit) offenders.push(`${full}: ${hit[0]}`);
      }
    };
    walk(join(root, "src"));
    expect(offenders).toEqual([]);
  });
});
