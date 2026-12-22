import type { ITheme } from "@xterm/xterm";
import { useSyncExternalStore } from "react";

import {
  type AppearanceMode,
  loadAppearance,
  saveAppearance,
} from "./appearancePersistence";
import type { ExtensionColorTheme } from "./extensionHost/colorThemes";
import {
  type ExtensionColorThemeSnapshot,
  extensionColorThemeModel,
} from "./models/ExtensionColorThemeModel";
import {
  type ExtensionIconThemeSnapshot,
  extensionIconThemeModel,
} from "./models/ExtensionIconThemeModel";
import {
  type ProductIconThemeSnapshot,
  productIconThemeModel,
} from "./models/ProductIconThemeModel";
import {
  type ThemeCatalogSnapshot,
  themeCatalogModel,
} from "./models/ThemeCatalogModel";
import {
  FALLBACK_TERMINAL_PALETTES,
  type ResolvedMode,
  resolveActiveVariant,
  resolveIconThemeFrom,
  resolveProductIconThemeFrom,
  terminalPaletteFor,
} from "./themeResolution";
import type {
  CatalogThemeVariant,
  IconThemeRecord,
  ProductIconThemeRecord,
  ThemeRecord,
} from "./utils/themeApi";

/**
 * The appearance store: the single source of truth for the app's appearance
 * mode (`system` | `light` | `dark`), the selected catalog theme, and the
 * selected catalog icon theme, all persisted across restarts (see
 * appearancePersistence).
 *
 * Theme *data* lives in the server-provided catalog (ThemeCatalogModel): the
 * store keeps only the selected ids and delegates resolution to
 * `themeResolution` — an unknown id resolves to the catalog default at render
 * time, and while the catalog is loading or unavailable the terminal falls
 * back to `FALLBACK_TERMINAL_PALETTES` and chrome to the kit's static blocks.
 * The derived light/dark `AppTheme` keeps driving the shell theme class
 * exactly as before.
 */

/** Light/dark appearance; unchanged shape for shell consumers. */
export type AppTheme = ResolvedMode;
export type { AppearanceMode, ResolvedMode };

export interface AppearanceState {
  mode: AppearanceMode;
  /** Selected catalog theme id (`themes.json`). */
  theme: string;
  /** Selected catalog icon-theme id (`icon-themes.json`). */
  iconTheme: string;
  /** Selected extension product-icon-theme id; `default` keeps kit sprites. */
  productIconTheme: string;
}

const MEDIA_QUERY = "(prefers-color-scheme: dark)";

function systemPrefersDark(): boolean {
  return window.matchMedia?.(MEDIA_QUERY)?.matches ?? false;
}

function deriveTheme(mode: AppearanceMode): AppTheme {
  if (mode === "system") return systemPrefersDark() ? "dark" : "light";
  return mode;
}

let state: AppearanceState = loadAppearance();
let activeTheme: AppTheme = deriveTheme(state.mode);
const listeners = new Set<() => void>();

// Live OS tracking: one module-level subscription, active for the lifetime
// of the app. A preference change only matters in `system` mode; explicit
// modes ignore it, and no persisted state is touched either way.
window.matchMedia?.(MEDIA_QUERY)?.addEventListener?.("change", () => {
  if (state.mode !== "system") return;
  const next = deriveTheme("system");
  if (next === activeTheme) return;
  activeTheme = next;
  for (const listener of listeners) listener();
});

// A catalog (re)load changes what the stored ids resolve to — palette,
// tokens, and glyph records — without touching the selection itself.
// Forward the publication so derived consumers repaint in place.
themeCatalogModel.subscribe(() => {
  for (const listener of listeners) listener();
});
extensionIconThemeModel.subscribe(() => {
  for (const listener of listeners) listener();
});
extensionColorThemeModel.subscribe(() => {
  for (const listener of listeners) listener();
});
productIconThemeModel.subscribe(() => {
  for (const listener of listeners) listener();
});

function setState(next: AppearanceState): void {
  if (
    next.mode === state.mode &&
    next.theme === state.theme &&
    next.iconTheme === state.iconTheme &&
    next.productIconTheme === state.productIconTheme
  ) {
    return;
  }
  state = next;
  activeTheme = deriveTheme(state.mode);
  saveAppearance(state);
  for (const listener of listeners) listener();
}

/** The full appearance state; referentially stable between changes. */
export function getAppearance(): Readonly<AppearanceState> {
  return state;
}

/** The derived light/dark appearance (shell theme class). */
export function getTheme(): AppTheme {
  return activeTheme;
}

/**
 * Resolved palettes, keyed by the catalog variant object. The parsed catalog
 * keeps its object identity until a (re)load replaces it, so a WeakMap gives
 * the identity stability `useSyncExternalStore` snapshots need without
 * holding stale palettes after a reload.
 */
const palettesByVariant = new WeakMap<CatalogThemeVariant, ITheme>();

function paletteForVariant(variant: CatalogThemeVariant): ITheme {
  let palette = palettesByVariant.get(variant);
  if (!palette) {
    palette = terminalPaletteFor(variant);
    palettesByVariant.set(variant, palette);
  }
  return palette;
}

/**
 * The resolved terminal palette for the selected theme and (by default) the
 * derived appearance. An explicit variant argument keeps the historical
 * single-argument call sites working. Resolution spans the built-in catalog
 * and the installed extensions' color themes; until any theme resolves — and
 * for themes without a variant for the mode — the default resolution of
 * `themeResolution` applies (the default theme's variant, else the legacy
 * fallback palettes when there is no catalog at all).
 */
export function getTerminalTheme(mode: AppTheme = activeTheme): ITheme {
  const catalog = themeCatalogModel.getSnapshot().themes;
  const active = resolveActiveVariant(
    catalog,
    extensionColorThemeRecords(),
    state.theme,
    mode,
  );
  if (!active) return FALLBACK_TERMINAL_PALETTES[mode];
  return paletteForVariant(active.variant);
}

export function setMode(mode: AppearanceMode): void {
  setState({ ...state, mode });
}

/**
 * Selects the catalog theme. The id persists verbatim even before the
 * catalog has loaded — resolution falls back to the default theme at render
 * time, and the next explicit choice overwrites storage.
 */
export function setTheme(theme: string): void {
  setState({ ...state, theme });
}

/**
 * Selects the file-icon theme (a catalog icon-theme id). Like setTheme, an
 * explicit change persists and notifies consumers; unknown ids resolve to
 * the catalog default at render time, so setting a stale id is safe.
 */
export function setIconTheme(iconTheme: string): void {
  setState({ ...state, iconTheme });
}

/**
 * Selects the product icon theme (an extension product-icon-theme id, or
 * `default` for the kit's sprite icons). Unknown or withdrawn ids fall back to
 * the sprites at render time.
 */
export function setProductIconTheme(productIconTheme: string): void {
  setState({ ...state, productIconTheme });
}

/** Flip-and-pin: writes the explicit mode opposite the rendered appearance. */
export function toggleMode(): void {
  setMode(activeTheme === "dark" ? "light" : "dark");
}

/** @deprecated Alias of toggleMode; kept for shell consumers. */
export function toggleTheme(): void {
  toggleMode();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): AppTheme {
  return useSyncExternalStore(subscribe, getTheme, getTheme);
}

export function useAppearance(): Readonly<AppearanceState> {
  return useSyncExternalStore(subscribe, getAppearance, getAppearance);
}

/**
 * The live-resolved terminal palette. Cached by catalog variant, so it keeps
 * its identity until the theme, mode, or catalog changes — which is what
 * makes it a valid `useSyncExternalStore` snapshot.
 */
export function useTerminalPalette(): ITheme {
  return useSyncExternalStore(subscribe, getTerminalTheme, getTerminalTheme);
}

/** The catalog model's snapshot (status, payloads, error) for React. */
export function useThemeCatalog(): ThemeCatalogSnapshot {
  return useSyncExternalStore(
    themeCatalogModel.subscribe,
    themeCatalogModel.getSnapshot,
    themeCatalogModel.getSnapshot,
  );
}

/** The installed extensions' icon themes for React. */
export function useExtensionIconThemes(): readonly IconThemeRecord[] {
  return useSyncExternalStore(
    extensionIconThemeModel.subscribe,
    getExtensionIconThemes,
    getExtensionIconThemes,
  );
}

function getExtensionIconThemes(): ExtensionIconThemeSnapshot["iconThemes"] {
  return extensionIconThemeModel.getSnapshot().iconThemes;
}

/** The installed extensions' color themes (full records) for React. */
export function useExtensionColorThemes(): readonly ExtensionColorTheme[] {
  return useSyncExternalStore(
    extensionColorThemeModel.subscribe,
    getExtensionColorThemes,
    getExtensionColorThemes,
  );
}

function getExtensionColorThemes(): ExtensionColorThemeSnapshot["themes"] {
  return extensionColorThemeModel.getSnapshot().themes;
}

/** The records the resolution helpers key on, derived from the color model. */
function extensionColorThemeRecords(): readonly ThemeRecord[] {
  return extensionColorThemeModel
    .getSnapshot()
    .themes.map((theme) => theme.record);
}

/**
 * The active icon theme's record, resolved across the built-in catalog and
 * installed extensions through the store's selection; `null` while no
 * available theme matches (callers paint the kit's generic sprite glyphs
 * then). Referentially stable between catalog, extension and selection
 * changes.
 */
export function useResolvedIconTheme(): IconThemeRecord | null {
  const snapshot = useThemeCatalog();
  const extensionThemes = useExtensionIconThemes();
  const { iconTheme } = useAppearance();
  return resolveIconThemeFrom(
    snapshot.status === "ready" ? snapshot.iconThemes : null,
    extensionThemes,
    iconTheme,
  );
}

/** The installed extensions' product icon themes for React. */
export function useExtensionProductIconThemes(): readonly ProductIconThemeRecord[] {
  return useSyncExternalStore(
    productIconThemeModel.subscribe,
    getExtensionProductIconThemes,
    getExtensionProductIconThemes,
  );
}

function getExtensionProductIconThemes(): ProductIconThemeSnapshot["productIconThemes"] {
  return productIconThemeModel.getSnapshot().productIconThemes;
}

/**
 * The active extension product icon theme, resolved through the store's
 * selection; `null` for the built-in default or a withdrawn selection.
 * Referentially stable between extension and selection changes.
 */
export function useResolvedProductIconTheme(): ProductIconThemeRecord | null {
  const extensionThemes = useExtensionProductIconThemes();
  const { productIconTheme } = useAppearance();
  return resolveProductIconThemeFrom(extensionThemes, productIconTheme);
}
