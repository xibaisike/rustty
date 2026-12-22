import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";

import type { CatalogTerminalPalette, ThemeRecord } from "../utils/themeApi";
import {
  extensionAddress,
  extensionResourceUrl,
  resolveExtensionPath,
} from "./extensionAddress";
import { type DerivationInput, deriveKitTokens } from "./themeDerivation";

/**
 * VS Code color themes (`contributes.themes`), converted into the app's own
 * representations: a `ThemeRecord` (terminal palette + derived chrome tokens)
 * for the picker and the terminal, and a monaco theme (syntax rules + colors)
 * for the code editor. One VS Code color theme is a single appearance
 * variant — its `uiTheme` decides whether it is the light or the dark variant.
 */

export interface ContributedColorTheme {
  readonly extensionId: string;
  readonly id: string;
  readonly label: string;
  readonly uiTheme: "vs" | "vs-dark" | "hc-light" | "hc-black";
  readonly address: string;
  readonly themeUrl: string;
}

/** One monaco syntax rule, structurally compatible with monaco's. */
export interface TokenThemeRule {
  token: string;
  foreground?: string;
  background?: string;
  fontStyle?: string;
}

/** A monaco `IStandaloneThemeData`, structurally — the app cannot name it. */
export interface StandaloneThemeData {
  base: "vs" | "vs-dark" | "hc-black" | "hc-light";
  inherit: boolean;
  rules: TokenThemeRule[];
  colors: Record<string, string>;
}

export interface ExtensionColorTheme {
  /** The converted theme for the picker and the terminal palette. */
  readonly record: ThemeRecord;
  /** The monaco theme name the code editor applies (`record.variant.editorTheme`). */
  readonly editorThemeName: string;
  /** The monaco theme data the code editor registers under that name. */
  readonly editorTheme: StandaloneThemeData;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

const UI_THEMES = new Set(["vs", "vs-dark", "hc-light", "hc-black"]);

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function safeId(value: string): string | null {
  if (
    value === "" ||
    value.includes("/") ||
    value.includes("\\") ||
    value.includes("..")
  ) {
    return null;
  }
  return value;
}

/** The first set color, or null when none is a non-empty string. */
function pick(
  colors: Record<string, unknown>,
  ...keys: string[]
): string | null {
  for (const key of keys) {
    const value = colors[key];
    if (typeof value === "string" && value !== "") return value;
  }
  return null;
}

/** `#rrggbb` with the given alpha, as `#rrggbbaa`. */
function hexAlpha(hex: string, alpha: number): string {
  if (!/^#[\da-f]{6}$/i.test(hex)) return hex;
  return `${hex}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;
}

/** Expands 3/4-digit hex shorthands (`#fff`, `#fff8`) to the 6/8-digit form.
 * Monaco's token-color table only accepts 6/8-digit hex, and it also feeds
 * `editor.foreground`/`editor.background` from the color map into that table;
 * other values pass through untouched. */
function normalizeHexColor(value: string): string {
  const match = /^#([\da-f]{3,4})$/i.exec(value.trim());
  if (!match) return value;
  return `#${[...match[1]].map((digit) => digit + digit).join("")}`;
}

/** A theme's color map with every shorthand hex value expanded. */
function normalizeColors(
  colors: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(colors)) {
    out[key] = typeof value === "string" ? normalizeHexColor(value) : value;
  }
  return out;
}

/** The color-theme contributions of the scan's installed extensions. */
export function contributedColorThemes(
  extensions: readonly unknown[],
  roots: ExtensionRoots = {},
): ContributedColorTheme[] {
  const contributions: ContributedColorTheme[] = [];
  for (const description of extensions) {
    if (!isRecord(description)) continue;
    const contributes = isRecord(description.contributes)
      ? description.contributes
      : null;
    const declared = contributes?.themes;
    if (!Array.isArray(declared)) continue;
    const address = extensionAddress(description, roots);
    if (address === "") continue;
    const identifier = isRecord(description.identifier)
      ? description.identifier
      : null;
    const extensionId =
      text(identifier?.value) || text(description.id) || address;
    for (const entry of declared) {
      if (!isRecord(entry)) continue;
      const label = text(entry.label).trim();
      const themePath = resolveExtensionPath(text(entry.path));
      if (label === "" || themePath === null) continue;
      const uiTheme = UI_THEMES.has(text(entry.uiTheme))
        ? (text(entry.uiTheme) as ContributedColorTheme["uiTheme"])
        : "vs";
      const id = safeId(text(entry.id).trim() || slugify(label));
      if (id === null) continue;
      contributions.push({
        extensionId,
        id,
        label,
        uiTheme,
        address,
        themeUrl: extensionResourceUrl(address, themePath),
      });
    }
  }
  return contributions;
}

const ANSI_KEYS = [
  "terminal.ansiBlack",
  "terminal.ansiRed",
  "terminal.ansiGreen",
  "terminal.ansiYellow",
  "terminal.ansiBlue",
  "terminal.ansiMagenta",
  "terminal.ansiCyan",
  "terminal.ansiWhite",
  "terminal.ansiBrightBlack",
  "terminal.ansiBrightRed",
  "terminal.ansiBrightGreen",
  "terminal.ansiBrightYellow",
  "terminal.ansiBrightBlue",
  "terminal.ansiBrightMagenta",
  "terminal.ansiBrightCyan",
  "terminal.ansiBrightWhite",
] as const;

const FALLBACK_ANSI: Record<"light" | "dark", readonly string[]> = {
  light: [
    "#20252b",
    "#b42318",
    "#286c00",
    "#8a6200",
    "#175cd3",
    "#9e2fa6",
    "#087f8c",
    "#f8f9fa",
    "#5d6975",
    "#d92d20",
    "#347c00",
    "#a87500",
    "#2e76dc",
    "#ae3ab4",
    "#0b9aab",
    "#ffffff",
  ],
  dark: [
    "#000000",
    "#d81e00",
    "#5ea702",
    "#cfae00",
    "#427ab3",
    "#89658e",
    "#00a7aa",
    "#dbded8",
    "#686a66",
    "#f54235",
    "#99e343",
    "#fdeb61",
    "#84b0d8",
    "#bc94b7",
    "#37e6e8",
    "#f1f1f0",
  ],
};

function terminalPalette(
  colors: Record<string, unknown>,
  dark: boolean,
): CatalogTerminalPalette {
  const fallback = FALLBACK_ANSI[dark ? "dark" : "light"];
  const background =
    pick(
      colors,
      "terminal.background",
      "editor.background",
      "panel.background",
    ) ?? (dark ? "#000000" : "#ffffff");
  const foreground =
    pick(colors, "terminal.foreground", "editor.foreground") ??
    (dark ? "#ffffff" : "#000000");
  const cursor =
    pick(colors, "terminalCursor.foreground", "editorCursor.foreground") ??
    foreground;
  const cursorAccent = pick(colors, "terminalCursor.background") ?? background;
  const selection =
    pick(
      colors,
      "terminal.selectionBackground",
      "editor.selectionBackground",
    ) ?? hexAlpha(foreground, 0.16);
  const ansi = ANSI_KEYS.map((key, index) => {
    const value = colors[key];
    return typeof value === "string" && value !== "" ? value : fallback[index];
  });
  return {
    background,
    foreground,
    cursor,
    cursorAccent,
    selection,
    ansi,
  };
}

/** Maps the VS Code color keys onto the kit's derivation inputs (design D3). */
function derivationInput(
  colors: Record<string, unknown>,
  dark: boolean,
): DerivationInput {
  const background =
    pick(
      colors,
      "editor.background",
      "terminal.background",
      "panel.background",
    ) ?? (dark ? "#000000" : "#ffffff");
  const foreground =
    pick(colors, "editor.foreground", "terminal.foreground") ??
    (dark ? "#ffffff" : "#000000");
  const muted =
    pick(
      colors,
      "sideBar.background",
      "editorWidget.background",
      "activityBar.background",
      "panel.background",
    ) ?? background;
  const mutedForeground =
    pick(
      colors,
      "sideBar.foreground",
      "editorWidget.foreground",
      "panelTitle.activeForeground",
    ) ?? foreground;
  const elevated =
    pick(
      colors,
      "editorWidget.background",
      "input.background",
      "dropdown.background",
      "sideBar.background",
    ) ?? background;
  const elevatedForeground =
    pick(
      colors,
      "editorWidget.foreground",
      "dropdown.foreground",
      "input.foreground",
    ) ?? foreground;
  const primary =
    pick(
      colors,
      "button.background",
      "focusBorder",
      "progressBar.background",
      "textLink.foreground",
    ) ?? (dark ? "#4c8bf5" : "#0969da");
  const primaryForeground = pick(colors, "button.foreground");
  const border =
    pick(
      colors,
      "editorWidget.border",
      "input.border",
      "dropdown.border",
      "panel.border",
    ) ?? muted;
  const selection = pick(
    colors,
    "editor.selectionBackground",
    "terminal.selectionBackground",
  );
  const error =
    pick(colors, "errorForeground", "inputValidation.errorBorder") ?? "#f85149";
  const warning = pick(colors, "editorWarning.foreground") ?? "#d29922";
  const success = pick(colors, "terminal.ansiGreen") ?? "#3fb950";
  const info = pick(colors, "editorInfo.foreground") ?? "#58a6ff";
  return {
    variant: dark ? "dark" : "light",
    surface: {
      background,
      foreground,
      muted,
      mutedForeground,
      elevated,
      elevatedForeground,
    },
    primary: {
      base: primary,
      foreground: primaryForeground ?? undefined,
    },
    interactive: {
      border,
      selection: selection ?? undefined,
    },
    status: { error, warning, success, info },
  };
}

/** The `tokenColors` array as monaco syntax rules. */
function monacoRules(tokenColors: unknown): TokenThemeRule[] {
  if (!Array.isArray(tokenColors)) return [];
  const rules: TokenThemeRule[] = [];
  for (const entry of tokenColors) {
    if (!isRecord(entry)) continue;
    const settings = isRecord(entry.settings) ? entry.settings : null;
    if (!settings) continue;
    const foreground =
      typeof settings.foreground === "string"
        ? normalizeHexColor(settings.foreground)
        : undefined;
    const background =
      typeof settings.background === "string"
        ? normalizeHexColor(settings.background)
        : undefined;
    const fontStyle =
      typeof settings.fontStyle === "string" ? settings.fontStyle : undefined;
    if (
      foreground === undefined &&
      background === undefined &&
      fontStyle === undefined
    ) {
      continue;
    }
    const scope = entry.scope;
    const token = Array.isArray(scope)
      ? scope.filter((s): s is string => typeof s === "string").join(",")
      : typeof scope === "string"
        ? scope
        : undefined;
    if (token === undefined || token === "") continue;
    rules.push({ token, foreground, background, fontStyle });
  }
  return rules;
}

/** The theme's color map as monaco colors, with only safe string entries. */
function monacoColors(colors: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(colors)) {
    if (key === "" || UNSAFE_KEYS.has(key)) continue;
    if (typeof value !== "string" || value === "") continue;
    out[key] = value;
  }
  return out;
}

/**
 * Converts one VS Code color theme into the app's records. A theme without
 * enough colors to build a palette is rejected (its loader skips it).
 */
export function convertContributedColorTheme(
  contribution: ContributedColorTheme,
  manifest: unknown,
): ExtensionColorTheme {
  if (!isRecord(manifest)) {
    throw new Error(`color theme "${contribution.id}" is not an object`);
  }
  const colors = normalizeColors(
    isRecord(manifest.colors) ? manifest.colors : {},
  );
  const dark =
    contribution.uiTheme === "vs-dark" || contribution.uiTheme === "hc-black";
  const terminal = terminalPalette(colors, dark);
  const tokens = deriveKitTokens(derivationInput(colors, dark));

  const base =
    contribution.uiTheme === "hc-light"
      ? "hc-light"
      : contribution.uiTheme === "hc-black"
        ? "hc-black"
        : contribution.uiTheme === "vs-dark"
          ? "vs-dark"
          : "vs";

  const editorThemeName = `ttyx-ext-${contribution.id}`;
  const editorTheme: StandaloneThemeData = {
    base,
    inherit: true,
    rules: monacoRules(manifest.tokenColors),
    colors: monacoColors(colors),
  };

  const variant = {
    editorTheme: editorThemeName,
    inheritsDefaults: false,
    tokens,
    terminal,
  };

  return {
    record: {
      id: contribution.id,
      name: contribution.label,
      description: null,
      variants: {
        light: dark ? null : variant,
        dark: dark ? variant : null,
      },
    },
    editorThemeName,
    editorTheme,
  };
}

export interface LoadExtensionColorThemesOptions {
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

/**
 * Fetches and converts every color theme the scan's extensions contribute.
 * A contribution that fails to load or parse is skipped and logged; the
 * remaining themes still load.
 */
export async function loadExtensionColorThemes(
  scan: ExtensionScan,
  roots: ExtensionRoots = {},
  options: LoadExtensionColorThemesOptions = {},
): Promise<ExtensionColorTheme[]> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const log =
    options.log ??
    ((message: string) => console.debug(`[colorTheme] ${message}`));
  const contributions = contributedColorThemes(scan.extensions, roots);
  if (contributions.length === 0) return [];

  const loaded = await Promise.all(
    contributions.map(async (contribution) => {
      try {
        const response = await fetchImpl(contribution.themeUrl, {
          signal: options.signal,
        });
        if (!response.ok) {
          log(
            `${contribution.extensionId} color theme "${contribution.id}" answered ${response.status}`,
          );
          return null;
        }
        return convertContributedColorTheme(
          contribution,
          await response.json(),
        );
      } catch (error) {
        if (options.signal?.aborted) return null;
        const reason = error instanceof Error ? error.message : String(error);
        log(
          `${contribution.extensionId} color theme "${contribution.id}" could not load: ${reason}`,
        );
        return null;
      }
    }),
  );

  const themes: ExtensionColorTheme[] = [];
  const seen = new Set<string>();
  for (const theme of loaded) {
    if (theme === null || seen.has(theme.record.id)) continue;
    seen.add(theme.record.id);
    themes.push(theme);
  }
  return themes;
}
