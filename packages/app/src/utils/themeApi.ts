import { apiUrl } from "./apiUrl";

/**
 * Client for the server-owned built-in theme catalog (change
 * register-builtin-theme-catalog, design D6/D8).
 *
 * Two discovery routes carry the whole catalog — `GET /api/appearance/themes`
 * and `GET /api/appearance/icon-themes` — plus one asset route per
 * glyph (`GET /api/appearance/icons/<themeId>/<glyphId>`), all under the
 * server's base path and its usual auth. A server without a catalog answers
 * every catalog route `503 {"code":"theme_catalog_unavailable"}`; that code
 * maps to `ThemeCatalogError` with `code === "theme_catalog_unavailable"` so
 * the catalog model can tell "no catalog" apart from a transport failure.
 *
 * Payloads are validated with hand-written shape guards in `fileApi.ts`'s
 * `parse*` style: anything malformed throws a plain `Error`, so a bad catalog
 * degrades to the same "unavailable" state as a missing one rather than
 * half-applying.
 */

/** The catalog format version this client understands. */
export const CATALOG_VERSION = 1;
export type CatalogVersion = typeof CATALOG_VERSION;

/** A variant's terminal palette: six colors plus the 16-entry ANSI table. */
export interface CatalogTerminalPalette {
  background: string;
  foreground: string;
  cursor: string;
  cursorAccent: string;
  selection: string;
  /** black, red, …, white, then brightBlack … brightWhite — exactly 16. */
  ansi: string[];
}

/**
 * One theme variant. `tokens` is the full kit token key set keyed by the
 * kebab token name without its `--` prefix, or `null` iff `inheritsDefaults`
 * (the default theme: chrome stays the kit's static light/dark blocks).
 */
export interface CatalogThemeVariant {
  editorTheme: string | null;
  inheritsDefaults: boolean;
  tokens: Record<string, string> | null;
  terminal: CatalogTerminalPalette;
}

export interface ThemeRecord {
  id: string;
  name: string;
  description: string | null;
  variants: {
    /** `null` (never absent) when the theme has no light variant. */
    light: CatalogThemeVariant | null;
    dark: CatalogThemeVariant | null;
  };
}

/** The `themes.json` payload. */
export interface ThemeCatalog {
  version: CatalogVersion;
  defaultThemeId: string;
  themes: ThemeRecord[];
}

export interface IconThemeDefaults {
  file: string | null;
  folder: string | null;
  folderExpanded: string | null;
  rootFolder: string | null;
  rootFolderExpanded: string | null;
}

export interface IconThemeRecord {
  id: string;
  name: string;
  /**
   * Every glyph the theme defines; the asset filename under its directory, and
   * the full resource URL for extension themes.
   */
  glyphs: Record<string, { asset: string; url?: string }>;
  defaults: IconThemeDefaults;
  /** Lower-cased exact file names → glyph id. */
  fileNames: Record<string, string>;
  /** Lower-cased extensions (no dot; multi-part allowed) → glyph id. */
  fileExtensions: Record<string, string>;
  /** Lower-cased folder names → glyph id. */
  folderNames: Record<string, string>;
  /** Lower-cased folder names → glyph id, for the expanded state. */
  folderNamesExpanded: Record<string, string>;
}

/** The `icon-themes.json` payload. */
export interface IconThemeCatalog {
  version: CatalogVersion;
  defaultIconThemeId: string;
  iconThemes: IconThemeRecord[];
}

export interface ProductIconFontFace {
  /** The generated CSS-safe family name this record's glyphs reference. */
  family: string;
  sources: Array<{ url: string; format: string }>;
  weight: string;
  style: string;
}

export interface ProductIconGlyph {
  character: string;
  fontFamily: string;
  fontWeight: string;
  fontStyle: string;
}

/** One extension-contributed product icon theme (Codicon replacement set). */
export interface ProductIconThemeRecord {
  id: string;
  name: string;
  fonts: ProductIconFontFace[];
  glyphs: Record<string, ProductIconGlyph>;
}

export interface ThemeCatalogPayload {
  themes: ThemeCatalog;
  iconThemes: IconThemeCatalog;
}

/** Error body the catalog routes answer with (notably the 503 contract). */
export interface ThemeApiErrorBody {
  code?: string;
  error?: string;
  message?: string;
}

export class ThemeCatalogError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, body: ThemeApiErrorBody) {
    super(body.message ?? `Theme catalog request failed: ${status}`);
    this.name = "ThemeCatalogError";
    this.status = status;
    this.code = body.code ?? body.error ?? "request_failed";
  }
}

// --- shape guards (fileApi.ts parse* style) --------------------------------

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} response is malformed.`);
  }
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

function nullableString(value: unknown, label: string): string | null {
  if (value === null) return null;
  return string(value, label);
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} response is malformed.`);
  }
  return value;
}

/** A plain string→string record; absent/`null` becomes `{}`. */
function stringMap(
  value: unknown,
  label: string,
  { optional = false }: { optional?: boolean } = {},
): Record<string, string> {
  if (optional && (value === undefined || value === null)) return {};
  const record = object(value, label);
  const result: Record<string, string> = {};
  for (const [key, entry] of Object.entries(record)) {
    result[key] = string(entry, label);
  }
  return result;
}

function parseTerminalPalette(
  value: unknown,
  label: string,
): CatalogTerminalPalette {
  const palette = object(value, label);
  const ansi = palette.ansi;
  if (
    !Array.isArray(ansi) ||
    ansi.length !== 16 ||
    ansi.some((entry) => typeof entry !== "string" || entry.length === 0)
  ) {
    throw new Error(`${label} response is malformed.`);
  }
  return {
    background: string(palette.background, label),
    foreground: string(palette.foreground, label),
    cursor: string(palette.cursor, label),
    cursorAccent: string(palette.cursorAccent, label),
    selection: string(palette.selection, label),
    ansi: [...(ansi as string[])],
  };
}

function parseVariant(value: unknown, label: string): CatalogThemeVariant {
  const variant = object(value, label);
  const inheritsDefaults = boolean(variant.inheritsDefaults, label);
  // The contract ties the two: inherited chrome carries no token map, a
  // self-contained one always does.
  if (inheritsDefaults && variant.tokens !== null) {
    throw new Error(`${label} response is malformed.`);
  }
  const tokens = inheritsDefaults ? null : stringMap(variant.tokens, label);
  return {
    editorTheme: nullableString(variant.editorTheme ?? null, label),
    inheritsDefaults,
    tokens,
    terminal: parseTerminalPalette(variant.terminal, label),
  };
}

function parseThemeRecord(value: unknown, label: string): ThemeRecord {
  const theme = object(value, label);
  const variants = object(theme.variants, label);
  // Both keys are always present in the payload; a missing variant is `null`,
  // never an absent key.
  if (!("light" in variants) || !("dark" in variants)) {
    throw new Error(`${label} response is malformed.`);
  }
  const light =
    variants.light === null ? null : parseVariant(variants.light, label);
  const dark =
    variants.dark === null ? null : parseVariant(variants.dark, label);
  if (light === null && dark === null) {
    throw new Error(`${label} response is malformed.`);
  }
  return {
    id: string(theme.id, label),
    name: string(theme.name, label),
    description: nullableString(theme.description ?? null, label),
    variants: { light, dark },
  };
}

/** Validates the `themes.json` payload; throws on any malformed entry. */
export function parseThemeCatalog(value: unknown): ThemeCatalog {
  const label = "Theme catalog";
  const catalog = object(value, label);
  if (catalog.version !== CATALOG_VERSION) {
    throw new Error(`${label} response is malformed.`);
  }
  const list = catalog.themes;
  if (!Array.isArray(list)) {
    throw new Error(`${label} response is malformed.`);
  }
  const themes = list.map((theme) => parseThemeRecord(theme, label));
  return {
    version: CATALOG_VERSION,
    defaultThemeId: string(catalog.defaultThemeId, label),
    themes,
  };
}

function parseIconThemeDefaults(
  value: unknown,
  label: string,
): IconThemeDefaults {
  const defaults = object(value, label);
  return {
    file: nullableString(defaults.file ?? null, label),
    folder: nullableString(defaults.folder ?? null, label),
    folderExpanded: nullableString(defaults.folderExpanded ?? null, label),
    rootFolder: nullableString(defaults.rootFolder ?? null, label),
    rootFolderExpanded: nullableString(
      defaults.rootFolderExpanded ?? null,
      label,
    ),
  };
}

function parseIconThemeRecord(value: unknown, label: string): IconThemeRecord {
  const theme = object(value, label);
  const glyphs = object(theme.glyphs, label);
  const parsedGlyphs: IconThemeRecord["glyphs"] = {};
  for (const [glyphId, glyph] of Object.entries(glyphs)) {
    const entry = object(glyph, label);
    parsedGlyphs[glyphId] = { asset: string(entry.asset, label) };
  }
  return {
    id: string(theme.id, label),
    name: string(theme.name, label),
    glyphs: parsedGlyphs,
    defaults: parseIconThemeDefaults(theme.defaults, label),
    fileNames: stringMap(theme.fileNames, label, { optional: true }),
    fileExtensions: stringMap(theme.fileExtensions, label, {
      optional: true,
    }),
    folderNames: stringMap(theme.folderNames, label, { optional: true }),
    folderNamesExpanded: stringMap(theme.folderNamesExpanded, label, {
      optional: true,
    }),
  };
}

/** Validates the `icon-themes.json` payload; throws on any malformed entry. */
export function parseIconThemeCatalog(value: unknown): IconThemeCatalog {
  const label = "Icon theme catalog";
  const catalog = object(value, label);
  if (catalog.version !== CATALOG_VERSION) {
    throw new Error(`${label} response is malformed.`);
  }
  const list = catalog.iconThemes;
  if (!Array.isArray(list)) {
    throw new Error(`${label} response is malformed.`);
  }
  const iconThemes = list.map((theme) => parseIconThemeRecord(theme, label));
  return {
    version: CATALOG_VERSION,
    defaultIconThemeId: string(catalog.defaultIconThemeId, label),
    iconThemes,
  };
}

// --- fetchers ---------------------------------------------------------------

async function parseErrorBody(response: Response): Promise<ThemeApiErrorBody> {
  try {
    return (await response.json()) as ThemeApiErrorBody;
  } catch {
    // Keep a typed error when a proxy returns a non-JSON response.
    return {};
  }
}

async function catalogRequest<T>(
  path: string,
  parse: (value: unknown) => T,
  opts?: { signal?: AbortSignal },
): Promise<T> {
  const response = await fetch(apiUrl(path), { signal: opts?.signal });
  if (!response.ok) {
    throw new ThemeCatalogError(
      response.status,
      await parseErrorBody(response),
    );
  }
  return parse(await response.json());
}

/** Fetches and validates the theme catalog (`GET /api/appearance/themes`). */
export function fetchThemeCatalog(opts?: {
  signal?: AbortSignal;
}): Promise<ThemeCatalog> {
  return catalogRequest("/api/appearance/themes", parseThemeCatalog, opts);
}

/** Fetches and validates the icon-theme catalog. */
export function fetchIconThemeCatalog(opts?: {
  signal?: AbortSignal;
}): Promise<IconThemeCatalog> {
  return catalogRequest(
    "/api/appearance/icon-themes",
    parseIconThemeCatalog,
    opts,
  );
}

/** Fetches both halves of the catalog together; either failure fails both. */
export async function fetchThemeCatalogPayload(opts?: {
  signal?: AbortSignal;
}): Promise<ThemeCatalogPayload> {
  const [themes, iconThemes] = await Promise.all([
    fetchThemeCatalog(opts),
    fetchIconThemeCatalog(opts),
  ]);
  return { themes, iconThemes };
}
