/**
 * The General section's terminal preferences (add-general-settings-section):
 * cursor, font, and Option-key behavior, kept per device like the other
 * immediate-apply sections. The defaults equal the presentation the app
 * shipped before the section existed, so a fresh device renders identically.
 *
 * The store owns its option keys: server SET_PREFERENCES frames skip them
 * (see Xterm.applyPreferences), while explicit URL-query overrides still win.
 */

import { useSyncExternalStore } from "react";

import { createPersistedStore } from "../persistence";

export type CursorStyle = "block" | "bar" | "underline";
export type TerminalFontWeight = "normal" | "bold" | number;

export interface GeneralPreferences {
  cursorStyle: CursorStyle;
  cursorBlink: boolean;
  fontFamily: string;
  fontWeight: TerminalFontWeight;
  fontSize: number;
  lineHeight: number;
  macOptionIsMeta: boolean;
}

export const GENERAL_STORAGE_KEY = "ttyx-general";

/** The font stack the app shipped with; the documented family default. */
export const DEFAULT_FONT_FAMILY =
  'Menlo,Consolas,"Liberation Mono",Courier,"PingFang SC","Hiragino Sans GB","Microsoft YaHei","Noto Sans Mono CJK SC",monospace';

export const FONT_SIZE_MIN = 6;
export const FONT_SIZE_MAX = 72;
export const LINE_HEIGHT_MIN = 1.0;
export const LINE_HEIGHT_MAX = 3.0;

export function defaultGeneralPreferences(): GeneralPreferences {
  return {
    cursorStyle: "block",
    cursorBlink: false,
    fontFamily: DEFAULT_FONT_FAMILY,
    fontWeight: "normal",
    fontSize: 13,
    lineHeight: 1.2,
    macOptionIsMeta: true,
  };
}

/**
 * The option keys General owns, as one set: the terminal wrapper diffs exactly
 * these on a store change, and applyPreferences skips exactly these.
 */
export const GENERAL_OWNED_KEYS: ReadonlySet<keyof GeneralPreferences> =
  new Set<keyof GeneralPreferences>([
    "cursorStyle",
    "cursorBlink",
    "fontFamily",
    "fontWeight",
    "fontSize",
    "lineHeight",
    "macOptionIsMeta",
  ]);

export function isGeneralOwnedKey(key: string): boolean {
  return GENERAL_OWNED_KEYS.has(key as keyof GeneralPreferences);
}

function isCursorStyle(value: unknown): value is CursorStyle {
  return value === "block" || value === "bar" || value === "underline";
}

function isFontWeight(value: unknown): value is TerminalFontWeight {
  if (value === "normal" || value === "bold") return true;
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 100 &&
    value <= 900
  );
}

function isFontSize(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= FONT_SIZE_MIN &&
    value <= FONT_SIZE_MAX
  );
}

function isLineHeight(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= LINE_HEIGHT_MIN &&
    value <= LINE_HEIGHT_MAX
  );
}

/**
 * Per-field validation: one bad entry falls back to that field's default
 * instead of resetting every other preference.
 */
function parse(value: unknown): GeneralPreferences | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const raw = value as Record<string, unknown>;
  const prefs = defaultGeneralPreferences();
  if (isCursorStyle(raw.cursorStyle)) prefs.cursorStyle = raw.cursorStyle;
  if (typeof raw.cursorBlink === "boolean") prefs.cursorBlink = raw.cursorBlink;
  if (typeof raw.fontFamily === "string" && raw.fontFamily.trim() !== "")
    prefs.fontFamily = raw.fontFamily;
  if (isFontWeight(raw.fontWeight)) prefs.fontWeight = raw.fontWeight;
  if (isFontSize(raw.fontSize)) prefs.fontSize = raw.fontSize;
  if (isLineHeight(raw.lineHeight)) prefs.lineHeight = raw.lineHeight;
  if (typeof raw.macOptionIsMeta === "boolean")
    prefs.macOptionIsMeta = raw.macOptionIsMeta;
  return prefs;
}

const store = createPersistedStore<GeneralPreferences>({
  key: GENERAL_STORAGE_KEY,
  version: 1,
  defaults: defaultGeneralPreferences,
  parse,
});

export function getGeneralPreferences(): GeneralPreferences {
  return store.get();
}

export function setGeneralPreference<K extends keyof GeneralPreferences>(
  key: K,
  value: GeneralPreferences[K],
): void {
  const current = store.get();
  if (Object.is(current[key], value)) return;
  store.set({ ...current, [key]: value });
}

export function resetGeneralPreferences(): void {
  store.set(defaultGeneralPreferences());
}

export function subscribeGeneralPreferences(listener: () => void): () => void {
  return store.subscribe(listener);
}

export function useGeneralPreferences(): GeneralPreferences {
  return useSyncExternalStore(
    subscribeGeneralPreferences,
    getGeneralPreferences,
    getGeneralPreferences,
  );
}

/** @internal Test isolation: restore defaults without touching other stores. */
export function __resetGeneralForTests(): void {
  store.set(defaultGeneralPreferences());
}
