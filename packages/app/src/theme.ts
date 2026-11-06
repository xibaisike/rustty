import type { ITheme } from "@xterm/xterm";
import { useSyncExternalStore } from "react";

import {
  type AppearanceMode,
  loadAppearance,
  saveAppearance,
} from "./appearancePersistence";
import {
  type ThemeCatalogSnapshot,
  themeCatalogModel,
} from "./models/ThemeCatalogModel";
import {
  defaultTheme,
  FALLBACK_TERMINAL_PALETTES,
  type ResolvedMode,
  resolveIconTheme,
  resolveTheme,
  resolveVariant,
  terminalPaletteFor,
} from "./themeResolution";
import type { CatalogThemeVariant, IconThemeRecord } from "./utils/themeApi";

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

function setState(next: AppearanceState): void {
  if (
    next.mode === state.mode &&
    next.theme === state.theme &&
    next.iconTheme === state.iconTheme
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
 * single-argument call sites working. Until the catalog is ready — and for
 * themes without a variant for the mode — the default resolution of
 * `themeResolution` applies (the default theme's variant, else the legacy
 * fallback palettes when there is no catalog at all).
 */
export function getTerminalTheme(mode: AppTheme = activeTheme): ITheme {
  const catalog = themeCatalogModel.getSnapshot().themes;
  if (!catalog) return FALLBACK_TERMINAL_PALETTES[mode];
  const theme = resolveTheme(catalog, state.theme);
  return paletteForVariant(resolveVariant(theme, mode, defaultTheme(catalog)));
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

/**
 * The active icon theme's catalog record, resolved through the store's
 * selection; `null` while the catalog is unavailable (callers paint the
 * kit's generic sprite glyphs then). Referentially stable between catalog
 * and selection changes.
 */
export function useResolvedIconTheme(): IconThemeRecord | null {
  const snapshot = useThemeCatalog();
  const { iconTheme } = useAppearance();
  if (snapshot.status !== "ready" || !snapshot.iconThemes) return null;
  return resolveIconTheme(snapshot.iconThemes, iconTheme) ?? null;
}
