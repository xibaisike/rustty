/**
 * Client-side port of the kit's theme derivation
 * (`packages/ui-kit/scripts/lib/theme-derivation.mjs`), so an installed
 * extension's VS Code color theme can resolve to the same full chrome token
 * set the built-in catalog carries. The generator and this module must stay in
 * sync: the color math below is a typed transcription of that file.
 */

export type DerivationVariant = "light" | "dark";

/** The inputs a VS Code color theme can express (design D3 subset). */
export interface DerivationInput {
  variant: DerivationVariant;
  surface: {
    background: string;
    foreground: string;
    muted: string;
    mutedForeground: string;
    elevated: string;
    elevatedForeground: string;
    overlay?: string;
    subtle?: string;
  };
  primary: { base: string; foreground?: string; muted?: string };
  interactive: { border: string; selection?: string };
  status: {
    error: string;
    warning: string;
    success: string;
    info: string;
  };
}

interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

function parseColor(value: string): Rgba | null {
  const hex = /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.exec(
    value.trim(),
  )?.[1];
  if (hex) {
    const full = hex.length < 5 ? [...hex].map((c) => c + c).join("") : hex;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
      a: full.length === 8 ? parseInt(full.slice(6), 16) / 255 : 1,
    };
  }
  const rgb =
    /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:\s*[,/]\s*([\d.]+))?\s*\)$/i.exec(
      value.trim(),
    );
  if (!rgb) return null;
  const r = Number(rgb[1]);
  const g = Number(rgb[2]);
  const b = Number(rgb[3]);
  const a = rgb[4] === undefined ? 1 : Number(rgb[4]);
  return [r, g, b].every((c) => c >= 0 && c <= 255) && a >= 0 && a <= 1
    ? { r, g, b, a }
    : null;
}

function over(front: Rgba, back: Rgba): Rgba {
  return {
    r: front.r * front.a + back.r * (1 - front.a),
    g: front.g * front.a + back.g * (1 - front.a),
    b: front.b * front.a + back.b * (1 - front.a),
    a: 1,
  };
}

function luminance(c: Rgba): number {
  const linear = (v: number): number =>
    v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4;
  return linear(c.r) * 0.2126 + linear(c.g) * 0.7152 + linear(c.b) * 0.0722;
}

function ratio(a: Rgba, b: Rgba): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const hexColor = (c: Rgba): string =>
  "#" +
  [c.r, c.g, c.b]
    .map((v) => Math.round(v).toString(16).padStart(2, "0"))
    .join("");

function generateScale(from: string, to: string, steps = 9): string[] {
  const start = parseColor(from);
  const end = parseColor(to);
  if (!start || !end) return Array(steps).fill(from);
  const result: string[] = [];
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    result.push(
      hexColor({
        r: Math.round(start.r + (end.r - start.r) * t),
        g: Math.round(start.g + (end.g - start.g) * t),
        b: Math.round(start.b + (end.b - start.b) * t),
        a: 1,
      }),
    );
  }
  return result;
}

function generateBaseScale(
  base: string,
  background: string,
  dark: boolean,
): string[] {
  const anchor = dark ? "#ffffff" : "#000000";
  const tints = [
    mixColor(base, background, 0.08),
    mixColor(base, background, 0.18),
    mixColor(base, background, 0.35),
    mixColor(base, background, 0.55),
  ];
  const shades = [
    mixColor(base, anchor, 0.15),
    mixColor(base, anchor, 0.3),
    mixColor(base, anchor, 0.5),
    mixColor(base, anchor, 0.7),
  ];
  return [...tints, base, ...shades];
}

function generateSurfaceScale(
  background: string,
  foreground: string,
): string[] {
  return generateScale(background, foreground, 9);
}

function contrastRatio(
  foreground: string,
  background: string,
  canvas = "#ffffff",
): number | null {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  const under = parseColor(canvas);
  if (!fg || !bg || !under) return null;
  const surface = over(bg, under);
  return ratio(over(fg, surface), surface);
}

function readableText(
  foreground: string,
  background: string,
  canvas = "#ffffff",
): string {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  const under = parseColor(canvas);
  if (!fg || !bg || !under) return foreground;
  const surface = over(bg, under);
  if (ratio(over(fg, surface), surface) >= 4.5) return foreground;
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const white = { r: 255, g: 255, b: 255, a: 1 };
  const target = ratio(black, surface) >= ratio(white, surface) ? black : white;
  let low = 0;
  let high = 1;
  let result = target;
  for (let step = 0; step < 16; step++) {
    const amount = (low + high) / 2;
    const candidate = {
      r: Math.round(fg.r + (target.r - fg.r) * amount),
      g: Math.round(fg.g + (target.g - fg.g) * amount),
      b: Math.round(fg.b + (target.b - fg.b) * amount),
      a: 1,
    };
    if (ratio(candidate, surface) >= 4.6) {
      result = candidate;
      high = amount;
    } else {
      low = amount;
    }
  }
  return hexColor(result);
}

function onColor(background: string, canvas: string): string {
  const black = contrastRatio("#000000", background, canvas);
  const white = contrastRatio("#ffffff", background, canvas);
  return black !== null && white !== null && black >= white
    ? "#000000"
    : "#ffffff";
}

function withOpacity(value: string, alpha: number): string {
  const color = parseColor(value);
  return color
    ? `${hexColor(color)}${Math.round(alpha * 255)
        .toString(16)
        .padStart(2, "0")}`
    : `color-mix(in srgb, ${value} ${alpha * 100}%, transparent)`;
}

function mixColor(
  foreground: string,
  background: string,
  amount: number,
  canvas = "#ffffff",
): string {
  const fg = parseColor(foreground);
  const bg = parseColor(background);
  const under = parseColor(canvas);
  return fg && bg && under
    ? hexColor(over({ ...fg, a: fg.a * amount }, over(bg, under)))
    : `color-mix(in srgb, ${foreground} ${amount * 100}%, ${background})`;
}

interface ResolvedTheme {
  variant: DerivationVariant;
  colors: {
    primary: {
      base: string;
      foreground: string;
      muted: string;
      hover: string;
      active: string;
    };
    surface: {
      background: string;
      foreground: string;
      muted: string;
      mutedForeground: string;
      elevated: string;
      elevatedForeground: string;
      overlay: string;
      subtle: string;
    };
    interactive: {
      border: string;
      borderHover: string;
      borderFocus: string;
      focus: string;
      focusRing: string;
      cursor: string;
      hover: string;
      active: string;
      selection: string;
      selectionForeground: string;
    };
    status: {
      error: string;
      errorForeground: string;
      errorBackground: string;
      errorBorder: string;
      warning: string;
      warningForeground: string;
      warningBackground: string;
      warningBorder: string;
      success: string;
      successForeground: string;
      successBackground: string;
      successBorder: string;
      info: string;
      infoForeground: string;
      infoBackground: string;
      infoBorder: string;
    };
  };
}

function resolveTheme(source: {
  metadata: { variant: DerivationVariant };
  colors: DerivationInput;
}): ResolvedTheme {
  const { metadata, colors: c } = source;
  const dark = metadata.variant === "dark";
  const neutral = dark ? "#ffffff" : "#000000";
  const p = c.primary.base;
  const s = {
    ...c.surface,
    elevatedForeground: c.surface.elevatedForeground ?? c.surface.foreground,
    overlay: c.surface.overlay ?? withOpacity("#000000", 0.6),
    subtle: c.surface.subtle ?? c.surface.muted,
  };
  const selection = c.interactive.selection ?? withOpacity(s.foreground, 0.16);
  const statusFamily = (name: "error" | "warning" | "success" | "info") => ({
    base: c.status[name],
    foreground: onColor(c.status[name], s.background),
    background: withOpacity(c.status[name], 0.125),
    border: withOpacity(c.status[name], 0.314),
  });
  const error = statusFamily("error");
  const warning = statusFamily("warning");
  const success = statusFamily("success");
  const info = statusFamily("info");
  return {
    variant: metadata.variant,
    colors: {
      primary: {
        ...c.primary,
        foreground: c.primary.foreground ?? onColor(p, s.background),
        muted: c.primary.muted ?? withOpacity(p, 0.5),
        hover: mixColor(p, neutral, 0.9),
        active: mixColor(p, neutral, 0.8),
      },
      surface: s,
      interactive: {
        borderHover: mixColor(c.interactive.border, s.foreground, 0.7),
        borderFocus: p,
        focus: p,
        focusRing: withOpacity(p, 0.5),
        cursor: s.foreground,
        hover: withOpacity(s.foreground, 0.07),
        active: withOpacity(s.foreground, 0.12),
        border: c.interactive.border,
        selection,
        selectionForeground: readableText(
          s.foreground,
          selection,
          s.background,
        ),
      },
      status: {
        error: error.base,
        errorForeground: error.foreground,
        errorBackground: error.background,
        errorBorder: error.border,
        warning: warning.base,
        warningForeground: warning.foreground,
        warningBackground: warning.background,
        warningBorder: warning.border,
        success: success.base,
        successForeground: success.foreground,
        successBackground: success.background,
        successBorder: success.border,
        info: info.base,
        infoForeground: info.foreground,
        infoBackground: info.background,
        infoBorder: info.border,
      },
    },
  };
}

interface ReadableThemeColors {
  tinted: {
    primary: string;
    error: string;
    info: string;
    success: string;
    warning: string;
  };
  status: {
    error: string;
    warning: string;
    success: string;
    info: string;
  };
  selectionForeground: string;
}

function getReadableThemeColors(theme: ResolvedTheme): ReadableThemeColors {
  const { surface, primary, status, interactive } = theme.colors;
  const dark = theme.variant === "dark";
  const tintedText = (seed: string, maximumTint: number): string => {
    let text = seed;
    for (const background of [
      surface.background,
      surface.elevated,
      surface.muted,
    ]) {
      text = readableText(
        text,
        mixColor(seed, background, maximumTint, surface.background),
        surface.background,
      );
    }
    return text;
  };
  return {
    tinted: {
      primary: tintedText(primary.base, dark ? 0.3 : 0.22),
      error: tintedText(status.error, dark ? 0.2 : 0.16),
      info: tintedText(status.info, 0.15),
      success: tintedText(status.success, 0.15),
      warning: tintedText(status.warning, 0.15),
    },
    status: {
      error: readableText(
        status.error,
        status.errorBackground,
        surface.background,
      ),
      warning: readableText(
        status.warning,
        status.warningBackground,
        surface.background,
      ),
      success: readableText(
        status.success,
        status.successBackground,
        surface.background,
      ),
      info: readableText(
        status.info,
        status.infoBackground,
        surface.background,
      ),
    },
    selectionForeground: readableText(
      interactive.selectionForeground,
      interactive.selection,
      surface.background,
    ),
  };
}

function tokenEntries(theme: ResolvedTheme): Array<[string, string]> {
  const { primary, surface, interactive, status } = theme.colors;
  const readable = getReadableThemeColors(theme);
  const v: Array<[string, string]> = [];
  v.push(["--background", surface.background]);
  v.push(["--foreground", surface.foreground]);
  v.push(["--muted", surface.muted]);
  v.push(["--muted-foreground", surface.mutedForeground]);
  v.push(["--card", surface.elevated]);
  v.push(["--card-foreground", surface.elevatedForeground]);
  v.push(["--popover", surface.elevated]);
  v.push(["--popover-foreground", surface.elevatedForeground]);
  v.push(["--border", interactive.border]);
  v.push(["--input", interactive.border]);
  v.push(["--primary", primary.base]);
  v.push(["--primary-foreground", primary.foreground]);
  v.push(["--secondary", surface.muted]);
  v.push(["--secondary-foreground", surface.foreground]);
  v.push(["--accent", surface.subtle]);
  v.push(["--accent-foreground", surface.foreground]);
  v.push(["--destructive", status.error]);
  v.push(["--destructive-foreground", status.errorForeground]);
  v.push(["--ring", interactive.focusRing]);
  v.push(["--sidebar", surface.muted]);
  v.push(["--sidebar-foreground", surface.mutedForeground]);
  v.push(["--sidebar-primary", primary.base]);
  v.push(["--sidebar-primary-foreground", primary.foreground]);
  v.push(["--sidebar-accent", surface.subtle]);
  v.push(["--sidebar-accent-foreground", surface.foreground]);
  v.push(["--sidebar-border", interactive.border]);
  v.push(["--sidebar-ring", interactive.focusRing]);
  v.push(["--primary-base", primary.base]);
  v.push(["--primary-hover", primary.hover]);
  v.push(["--primary-active", primary.active]);
  v.push(["--primary-muted", primary.muted]);
  const dark = theme.variant === "dark";
  const baseScale = generateBaseScale(primary.base, surface.background, dark);
  for (let i = 0; i < 9; i++) {
    v.push([`--base-${i + 1}`, baseScale[i]]);
  }
  v.push(["--surface-background", surface.background]);
  v.push(["--surface-foreground", surface.foreground]);
  v.push(["--surface-muted", surface.muted]);
  v.push(["--surface-muted-foreground", surface.mutedForeground]);
  v.push(["--surface-elevated", surface.elevated]);
  v.push(["--surface-elevated-foreground", surface.elevatedForeground]);
  v.push(["--surface-overlay", surface.overlay]);
  v.push(["--surface-subtle", surface.subtle]);
  const surfaceScale = generateSurfaceScale(
    surface.background,
    surface.foreground,
  );
  for (let i = 0; i < 9; i++) {
    v.push([`--surface-${i + 1}`, surfaceScale[i]]);
  }
  v.push(["--interactive-border", interactive.border]);
  v.push(["--interactive-border-hover", interactive.borderHover]);
  v.push(["--interactive-border-focus", interactive.borderFocus]);
  v.push(["--interactive-selection", interactive.selection]);
  v.push(["--interactive-selection-foreground", readable.selectionForeground]);
  v.push(["--interactive-focus", interactive.focus]);
  v.push(["--interactive-focus-ring", interactive.focusRing]);
  v.push(["--interactive-cursor", interactive.cursor]);
  v.push(["--interactive-hover", interactive.hover]);
  v.push(["--interactive-active", interactive.active]);
  for (const name of ["error", "warning", "success", "info"] as const) {
    v.push([`--status-${name}`, status[name]]);
    v.push([`--status-${name}-foreground`, status[`${name}Foreground`]]);
    v.push([`--status-${name}-background`, status[`${name}Background`]]);
    v.push([`--status-${name}-border`, status[`${name}Border`]]);
  }
  v.push(["--primary-text", readable.tinted.primary]);
  v.push(["--error-text", readable.tinted.error]);
  v.push(["--info-text", readable.tinted.info]);
  v.push(["--success-text", readable.tinted.success]);
  v.push(["--warning-text", readable.tinted.warning]);
  for (const name of ["error", "warning", "success", "info"] as const) {
    v.push([`--status-${name}-text`, readable.status[name]]);
  }
  return v;
}

/**
 * Derives the full chrome token map for one variant, keyed by the kebab token
 * name without its `--` prefix (the shape `AppearanceTokensDriver` publishes).
 */
export function deriveKitTokens(
  input: DerivationInput,
): Record<string, string> {
  const resolved = resolveTheme({
    metadata: { variant: input.variant },
    colors: input,
  });
  return Object.fromEntries(
    tokenEntries(resolved).map(([name, value]) => [name.slice(2), value]),
  );
}
