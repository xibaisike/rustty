/**
 * Persistence for the appearance store (change register-builtin-theme-catalog,
 * design D9): the selected appearance mode, catalog theme id, catalog
 * icon-theme id, and extension product-icon-theme id survive restarts via the
 * `ttyd-appearance` localStorage key, following the dock modules' storage
 * conventions (JSON payload, try/catch around every access).
 *
 * The payload is versioned. v2 (`{v: 2, mode, theme, iconTheme,
 * productIconTheme}`) loads verbatim; v1 (`{v: 1, mode, family, iconTheme}`)
 * migrates through the
 * static alias table below, keeping the mode. Validation is two-phase by
 * design: the catalog has not loaded when storage is read, so any *string* id
 * is accepted here and `themeResolution` resolves unknowns to the defaults at
 * render time — the raw id stays in storage so a catalog that later contains
 * it applies it, and the next explicit selection overwrites it. An
 * unparseable payload falls back to the defaults. Writes happen only on
 * explicit appearance changes — loading never writes, so a fresh install
 * stays storage-free and continues to track the OS preference.
 */

export type AppearanceMode = "system" | "light" | "dark";

export interface AppearanceSelection {
  mode: AppearanceMode;
  /** Catalog theme id (`themes.json`); the default is `terax-default`. */
  theme: string;
  /** Catalog icon-theme id (`icon-themes.json`); the default is `webstorm`. */
  iconTheme: string;
  /** Extension product-icon-theme id; the built-in codicon set is `default`. */
  productIconTheme: string;
}

interface PersistedAppearanceV2 extends AppearanceSelection {
  v: 2;
}

/** v1 shape (pre-catalog): a terminal palette family instead of a theme. */
interface PersistedAppearanceV1 {
  v: 1;
  mode: unknown;
  family?: unknown;
  iconTheme?: unknown;
}

const STORAGE_KEY = "ttyd-appearance";

/** The catalog's pinned defaults (design D5/D9). */
export const DEFAULT_THEME_ID = "terax-default";
export const DEFAULT_ICON_THEME_ID = "webstorm";
export const DEFAULT_PRODUCT_ICON_THEME_ID = "default";

export const DEFAULT_APPEARANCE: AppearanceSelection = {
  mode: "system",
  theme: DEFAULT_THEME_ID,
  iconTheme: DEFAULT_ICON_THEME_ID,
  productIconTheme: DEFAULT_PRODUCT_ICON_THEME_ID,
};

/**
 * v1 → v2 aliases: the legacy `builtin:<slug>` palette families map onto the
 * catalog theme of the same slug, and the two sprite-mapped icon themes both
 * land on the catalog's default icon theme (`webstorm`) — no manifest exists
 * for either, so the catalog default is the equivalent (design D9).
 */
const V1_THEME_ALIASES: Record<string, string> = {
  "builtin:default": DEFAULT_THEME_ID,
};

const V1_ICON_THEME_ALIASES: Record<string, string> = {
  "builtin:simple": DEFAULT_ICON_THEME_ID,
  "builtin:file-types": DEFAULT_ICON_THEME_ID,
};

function migrateThemeId(family: string): string {
  const aliased = V1_THEME_ALIASES[family];
  if (aliased !== undefined) return aliased;
  const prefix = "builtin:";
  return family.startsWith(prefix) ? family.slice(prefix.length) : family;
}

function migrateIconThemeId(iconTheme: string): string {
  return V1_ICON_THEME_ALIASES[iconTheme] ?? iconTheme;
}

function isMode(value: unknown): value is AppearanceMode {
  return value === "system" || value === "light" || value === "dark";
}

/** Any string id is kept; a non-string degrades that one dimension. */
function asString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Reads and validates the persisted appearance; defaults on any problem. */
export function loadAppearance(): AppearanceSelection {
  let raw: string | null = null;
  try {
    raw = window.localStorage.getItem(STORAGE_KEY);
  } catch {
    // localStorage unavailable (private browsing, quota): session defaults.
    return { ...DEFAULT_APPEARANCE };
  }
  if (raw === null) return { ...DEFAULT_APPEARANCE };

  try {
    const parsed = JSON.parse(raw) as
      | Partial<PersistedAppearanceV2>
      | Partial<PersistedAppearanceV1>
      | null;
    if (!parsed || typeof parsed !== "object" || !isMode(parsed.mode)) {
      return { ...DEFAULT_APPEARANCE };
    }
    if (parsed.v === 2) {
      const v2 = parsed as Partial<PersistedAppearanceV2>;
      return {
        mode: parsed.mode,
        theme: asString(v2.theme) ?? DEFAULT_THEME_ID,
        iconTheme: asString(v2.iconTheme) ?? DEFAULT_ICON_THEME_ID,
        productIconTheme:
          asString(v2.productIconTheme) ?? DEFAULT_PRODUCT_ICON_THEME_ID,
      };
    }
    if (parsed.v === 1) {
      const v1 = parsed as Partial<PersistedAppearanceV1>;
      const family = asString(v1.family);
      const iconTheme = asString(v1.iconTheme);
      return {
        mode: parsed.mode,
        theme: family === null ? DEFAULT_THEME_ID : migrateThemeId(family),
        iconTheme:
          iconTheme === null
            ? DEFAULT_ICON_THEME_ID
            : migrateIconThemeId(iconTheme),
        productIconTheme: DEFAULT_PRODUCT_ICON_THEME_ID,
      };
    }
  } catch {
    // Unparseable payload: fall through to defaults.
  }
  return { ...DEFAULT_APPEARANCE };
}

/** Persists an explicit appearance change; storage failures are ignored. */
export function saveAppearance(selection: AppearanceSelection): void {
  try {
    const payload: PersistedAppearanceV2 = { v: 2, ...selection };
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // localStorage unavailable (private browsing, quota): the selection
    // applies for this session only.
  }
}
