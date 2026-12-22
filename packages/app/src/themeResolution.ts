import type { ITheme } from "@xterm/xterm";

import { DEFAULT_PRODUCT_ICON_THEME_ID } from "./appearancePersistence";
import { apiUrl } from "./utils/apiUrl";
import type {
  CatalogThemeVariant,
  IconThemeCatalog,
  IconThemeRecord,
  ProductIconThemeRecord,
  ThemeCatalog,
  ThemeRecord,
} from "./utils/themeApi";

/**
 * Pure resolution rules for the catalog-driven appearance (change
 * register-builtin-theme-catalog, design D8/D10). Everything here is a pure
 * function over the parsed catalog payloads — no fetching, no store, no
 * color math: a theme arrives as a ready token map plus a terminal palette,
 * and these helpers pick the variant or glyph and re-key it.
 */

/** The resolved (never `system`) appearance a variant is picked for. */
export type ResolvedMode = "light" | "dark";

const ANSI_KEYS = [
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

/**
 * The terminal palettes the app renders while no catalog is available
 * (loading or unavailable): the values the legacy store resolved for the
 * default family — dark background included its 0.8 dim, which the catalog
 * generator now bakes into the catalog itself.
 */
export const FALLBACK_TERMINAL_PALETTES: Record<ResolvedMode, ITheme> = {
  light: {
    foreground: "#20252b",
    background: "#f8f9fa",
    cursor: "#286c00",
    black: "#20252b",
    red: "#b42318",
    green: "#286c00",
    yellow: "#8a6200",
    blue: "#175cd3",
    magenta: "#9e2fa6",
    cyan: "#087f8c",
    white: "#f8f9fa",
    brightBlack: "#5d6975",
    brightRed: "#d92d20",
    brightGreen: "#347c00",
    brightYellow: "#a87500",
    brightBlue: "#2e76dc",
    brightMagenta: "#ae3ab4",
    brightCyan: "#0b9aab",
    brightWhite: "#ffffff",
  },
  dark: {
    foreground: "#d2d2d2",
    background: "#222222",
    cursor: "#adadad",
    black: "#000000",
    red: "#d81e00",
    green: "#5ea702",
    yellow: "#cfae00",
    blue: "#427ab3",
    magenta: "#89658e",
    cyan: "#00a7aa",
    white: "#dbded8",
    brightBlack: "#686a66",
    brightRed: "#f54235",
    brightGreen: "#99e343",
    brightYellow: "#fdeb61",
    brightBlue: "#84b0d8",
    brightMagenta: "#bc94b7",
    brightCyan: "#37e6e8",
    brightWhite: "#f1f1f0",
  },
};

/** The catalog's default theme record (its `defaultThemeId`). */
export function defaultTheme(catalog: ThemeCatalog): ThemeRecord {
  return (
    catalog.themes.find((theme) => theme.id === catalog.defaultThemeId) ??
    catalog.themes[0]
  );
}

/** The theme for an id; unknown ids resolve to the catalog default. */
export function resolveTheme(
  catalog: ThemeCatalog,
  themeId: string,
): ThemeRecord {
  return (
    catalog.themes.find((theme) => theme.id === themeId) ??
    defaultTheme(catalog)
  );
}

/** The icon theme for an id; unknown ids resolve to the catalog default. */
export function resolveIconTheme(
  catalog: IconThemeCatalog,
  iconThemeId: string,
): IconThemeRecord | undefined {
  return (
    catalog.iconThemes.find((theme) => theme.id === iconThemeId) ??
    catalog.iconThemes.find(
      (theme) => theme.id === catalog.defaultIconThemeId,
    ) ??
    catalog.iconThemes[0]
  );
}

/**
 * The variant a theme renders with for a mode (design D10): the theme's own
 * variant when it has one, otherwise the *default theme's* variant for that
 * mode — chrome and terminal fall back together, never mixing one theme's
 * tokens with another's palette. The last-ditch fallbacks (a default that
 * itself lacks the mode) keep the function total on a hand-built payload.
 */
export function resolveVariant(
  theme: ThemeRecord,
  mode: ResolvedMode,
  fallback: ThemeRecord,
): CatalogThemeVariant {
  const other: ResolvedMode = mode === "dark" ? "light" : "dark";
  const variant =
    theme.variants[mode] ??
    fallback.variants[mode] ??
    fallback.variants[other] ??
    theme.variants[other];
  if (!variant) {
    // Unreachable for a payload that passed the guards (a theme always has
    // at least one variant); keeps the return type honest.
    throw new Error(`Theme "${theme.id}" has no variants.`);
  }
  return variant;
}

/**
 * The variant's chrome token overrides, keyed by the kit token name without
 * its `--` prefix. The default/inherited theme publishes nothing: the kit's
 * static light/dark blocks stay authoritative for it.
 */
export function tokensFor(
  variant: CatalogThemeVariant,
): Record<string, string> {
  return variant.inheritsDefaults ? {} : (variant.tokens ?? {});
}

/** Re-keys a catalog terminal palette onto xterm's `ITheme`. */
export function terminalPaletteFor(variant: CatalogThemeVariant): ITheme {
  const palette: ITheme = {
    background: variant.terminal.background,
    foreground: variant.terminal.foreground,
    cursor: variant.terminal.cursor,
    cursorAccent: variant.terminal.cursorAccent,
    selectionBackground: variant.terminal.selection,
  };
  variant.terminal.ansi.forEach((color, index) => {
    palette[ANSI_KEYS[index]] = color;
  });
  return palette;
}

/**
 * The glyph for a file (design D5/D10): the theme's exact lower-cased
 * file-name rule first, then the longest matching extension suffix
 * (`spec.ts` beats `ts`), then the theme's default file glyph.
 */
export function resolveFileGlyph(
  iconTheme: IconThemeRecord,
  name: string,
): string | null {
  const base = (name.split("/").pop() ?? name).toLowerCase();
  const exact = iconTheme.fileNames[base];
  if (exact !== undefined) return exact;

  // Try every extension suffix from the leftmost dot (longest) rightwards.
  // A leading dot (".gitignore") is a name, not an extension.
  let dot = base.indexOf(".");
  while (dot > 0 && dot < base.length - 1) {
    const hit = iconTheme.fileExtensions[base.slice(dot + 1)];
    if (hit !== undefined) return hit;
    dot = base.indexOf(".", dot + 1);
  }
  return iconTheme.defaults.file;
}

/**
 * The glyph for a folder (design D5/D10): expanded rows use the theme's
 * expanded-name rules and expanded default, falling back to the collapsed
 * rules when the theme declares no expanded set (e.g. `symbols`).
 */
export function resolveFolderGlyph(
  iconTheme: IconThemeRecord,
  name: string,
  expanded: boolean,
): string | null {
  const base = (name.split("/").pop() ?? name).toLowerCase();
  if (expanded) {
    const expandedHit =
      iconTheme.folderNamesExpanded[base] ?? iconTheme.defaults.folderExpanded;
    if (expandedHit !== undefined && expandedHit !== null) return expandedHit;
  }
  return iconTheme.folderNames[base] ?? iconTheme.defaults.folder;
}

/** The glyph asset route (design D6), under the app's base path. */
export function iconAssetUrl(themeId: string, glyphId: string): string {
  return apiUrl(
    `/api/appearance/icons/${encodeURIComponent(themeId)}/${encodeURIComponent(glyphId)}`,
  );
}

/**
 * The URL a glyph is fetched from: an extension theme's own resource URL when
 * it has one, otherwise the built-in catalog asset route.
 */
export function iconGlyphUrl(
  iconTheme: IconThemeRecord,
  glyphId: string,
): string | null {
  const glyph = iconTheme.glyphs[glyphId];
  if (!glyph) return null;
  return glyph.url ?? iconAssetUrl(iconTheme.id, glyphId);
}

/**
 * The built-in catalog's icon themes followed by the extension themes whose
 * ids a built-in theme does not already own, so a built-in contribution wins
 * a collision and the built-in order stays stable.
 */
export function mergeIconThemes(
  catalog: IconThemeCatalog | null,
  extensionThemes: readonly IconThemeRecord[],
): readonly IconThemeRecord[] {
  const merged: IconThemeRecord[] = [];
  const seen = new Set<string>();
  for (const theme of [...(catalog?.iconThemes ?? []), ...extensionThemes]) {
    if (seen.has(theme.id)) continue;
    seen.add(theme.id);
    merged.push(theme);
  }
  return merged;
}

/**
 * The built-in catalog's color themes followed by the extension themes whose
 * ids a built-in theme does not already own, so a built-in contribution wins
 * a collision and the built-in order stays stable.
 */
export function mergeThemes(
  catalog: ThemeCatalog | null,
  extensionThemes: readonly ThemeRecord[],
): readonly ThemeRecord[] {
  const merged: ThemeRecord[] = [];
  const seen = new Set<string>();
  for (const theme of [...(catalog?.themes ?? []), ...extensionThemes]) {
    if (seen.has(theme.id)) continue;
    seen.add(theme.id);
    merged.push(theme);
  }
  return merged;
}

/**
 * The color theme for an id across built-in and extension themes. Unknown ids
 * resolve to the built-in default, and a selection with no catalog at all and
 * no matching extension theme resolves to `null`.
 */
export function resolveThemeFrom(
  catalog: ThemeCatalog | null,
  extensionThemes: readonly ThemeRecord[],
  themeId: string,
): ThemeRecord | null {
  const selected = mergeThemes(catalog, extensionThemes).find(
    (theme) => theme.id === themeId,
  );
  if (selected) return selected;
  if (!catalog) return null;
  return defaultTheme(catalog);
}

/**
 * The resolved theme and the variant it renders for a mode, across the
 * built-in catalog and installed extensions. `null` when no catalog is loaded
 * and no extension theme matches the selection (callers paint the legacy
 * fallback then).
 */
export function resolveActiveVariant(
  catalog: ThemeCatalog | null,
  extensionThemes: readonly ThemeRecord[],
  themeId: string,
  mode: ResolvedMode,
): { theme: ThemeRecord; variant: CatalogThemeVariant } | null {
  const theme = resolveThemeFrom(catalog, extensionThemes, themeId);
  if (!theme) return null;
  const fallback = catalog ? defaultTheme(catalog) : theme;
  return { theme, variant: resolveVariant(theme, mode, fallback) };
}

/**
 * Resolves the selected icon theme across built-in and extension themes. An
 * explicit extension selection works before the built-in catalog is ready;
 * any unknown or withdrawn selection falls back to the built-in default once
 * the catalog is available.
 */
export function resolveIconThemeFrom(
  catalog: IconThemeCatalog | null,
  extensionThemes: readonly IconThemeRecord[],
  iconThemeId: string,
): IconThemeRecord | null {
  const selected = mergeIconThemes(catalog, extensionThemes).find(
    (theme) => theme.id === iconThemeId,
  );
  if (selected) return selected;
  if (!catalog) return null;
  return resolveIconTheme(catalog, iconThemeId) ?? null;
}

/**
 * Resolves the selected extension product icon theme. The built-in default
 * and any unknown or withdrawn extension selection resolve to `null`, so
 * callers paint the kit's sprite icons.
 */
export function resolveProductIconThemeFrom(
  extensionThemes: readonly ProductIconThemeRecord[],
  productIconThemeId: string,
): ProductIconThemeRecord | null {
  if (productIconThemeId === DEFAULT_PRODUCT_ICON_THEME_ID) return null;
  return (
    extensionThemes.find((theme) => theme.id === productIconThemeId) ?? null
  );
}
