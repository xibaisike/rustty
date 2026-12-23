// Kit-theme bridge for monaco (design.md decision 7). Both theme variants
// are re-derived from the live tokens whenever the root `.dark` class flips,
// so mounted editors restyle without remounting and without any component
// knowledge of how the consumer toggles themes.

import { tokenToHex, withAlpha } from "./color";
import type { MonacoRuntime } from "./loader";

export const KIT_THEME_LIGHT = "ttyx-light";
export const KIT_THEME_DARK = "ttyx-dark";

export function isDarkThemeActive(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("dark")
  );
}

export function currentKitThemeName(): string {
  return isDarkThemeActive() ? KIT_THEME_DARK : KIT_THEME_LIGHT;
}

/**
 * A caller-registered editor theme (extension color themes). The shape is
 * monaco's `IStandaloneThemeData`, restated so consumers do not need the
 * ambient `monaco` global to describe one.
 */
export interface EditorThemeData {
  base: "vs" | "vs-dark" | "hc-black" | "hc-light";
  inherit: boolean;
  rules: Array<{
    token: string;
    foreground?: string;
    background?: string;
    fontStyle?: string;
  }>;
  colors: Record<string, string>;
}

/** Every runtime the kit has themed, so late registrations reach live editors. */
const knownRuntimes = new Set<MonacoRuntime>();
/** Custom themes by their registration name, held until a runtime appears. */
const customThemes = new Map<string, EditorThemeData>();
/** The active custom theme name; `null` keeps the kit theme. */
let activeCustomTheme: string | null = null;

function activeThemeName(): string {
  return activeCustomTheme ?? currentKitThemeName();
}

/**
 * Registers (or replaces) a custom editor theme under a unique name, defining
 * it on every already-loaded runtime so a selection made before an editor
 * mounted still applies when one mounts.
 */
export function registerEditorTheme(name: string, data: EditorThemeData): void {
  customThemes.set(name, data);
  for (const runtime of knownRuntimes) {
    runtime.editor.defineTheme(name, data);
    if (activeCustomTheme === name) runtime.editor.setTheme(name);
  }
}

/**
 * Makes a registered custom theme the active editor theme; `null` restores the
 * kit theme. Unregistered names are ignored, so callers must register first.
 */
export function setActiveEditorTheme(name: string | null): void {
  activeCustomTheme = name !== null && customThemes.has(name) ? name : null;
  for (const runtime of knownRuntimes) {
    runtime.editor.setTheme(activeThemeName());
  }
}

/** Alpha levels for the fills monaco draws *over* the document. VSCode keeps
 *  its own equivalents in the same range (≈13% line wash, ≈25% word range,
 *  ≈20% hatching, ≈40% slider): opaque values hide the code they mark. */
const WORD_FILL_ALPHA = 0.26;
const HATCH_FILL_ALPHA = 0.2;
const SLIDER_FILL_ALPHA = 0.4;

/** Reads kit tokens off the live document into monaco's color map. */
export function kitThemeColors(): Record<string, string> {
  const t = (token: string) => tokenToHex(token);
  /** A solid token, restated at `alpha` because monaco paints it over code. */
  const tint = (token: string, alpha: number) =>
    withAlpha(t(token), alpha) ?? "";
  const map: Record<string, string> = {
    "editor.background": t("--card") ?? t("--background") ?? "",
    "editor.foreground": t("--foreground") ?? "",
    editorGroupHeaderBackground: t("--background") ?? "",
    "editorGutter.background": t("--card") ?? t("--background") ?? "",
    "editorLineNumber.foreground": t("--muted-foreground") ?? "",
    "editorLineNumber.activeForeground": t("--foreground") ?? "",
    "editor.selectionBackground": t("--interactive-selection") ?? "",
    "editor.inactiveSelectionBackground": t("--muted") ?? "",
    "editor.lineHighlightBackground": t("--muted") ?? "",
    "editor.lineHighlightBorder": "",
    "editorCursor.foreground":
      t("--interactive-cursor") ?? t("--foreground") ?? "",
    "editorWhitespace.foreground": t("--muted-foreground") ?? "",
    "editorIndentGuide.background1": t("--border") ?? "",
    "editorIndentGuide.activeBackground1": t("--muted-foreground") ?? "",
    "editorBracketMatch.background": t("--muted") ?? "",
    "editorBracketMatch.border": t("--muted-foreground") ?? "",
    "editorWidget.background": t("--popover") ?? t("--background") ?? "",
    "editorWidget.foreground":
      t("--popover-foreground") ?? t("--foreground") ?? "",
    "editorWidget.border": t("--border") ?? "",
    "editorError.foreground": t("--status-error-text") ?? "",
    "editorWarning.foreground": t("--status-warning-text") ?? "",
    "editorInfo.foreground": t("--status-info-text") ?? "",
    "editorError.background": "",
    "editorWarning.background": "",
    "editorMarkerNavigation.background": t("--popover") ?? "",
    "editorRuler.foreground": t("--border") ?? "",
    "scrollbarSlider.background": tint("--muted-foreground", SLIDER_FILL_ALPHA),
    "scrollbarSlider.hoverBackground": tint(
      "--muted-foreground",
      SLIDER_FILL_ALPHA + 0.2,
    ),
    "scrollbarSlider.activeBackground": tint(
      "--muted-foreground",
      SLIDER_FILL_ALPHA + 0.4,
    ),
    "minimap.background": t("--background") ?? "",
    "minimapSlider.background": tint("--muted-foreground", HATCH_FILL_ALPHA),
    // Word-range fills sit on top of the line wash, so they take the solid
    // status hue at its own translucent strength; `-background` already
    // carries the line wash's alpha, which is why the lines use it as-is.
    "diffEditor.insertedTextBackground": tint(
      "--status-success",
      WORD_FILL_ALPHA,
    ),
    "diffEditor.insertedLineBackground": t("--status-success-background") ?? "",
    "diffEditor.removedTextBackground": tint("--status-error", WORD_FILL_ALPHA),
    "diffEditor.removedLineBackground": t("--status-error-background") ?? "",
    // Empty-range hatching and the overview's viewport marker: both are
    // painted over the canvas, never as a solid surface.
    "diffEditor.diagonalFill": tint("--muted-foreground", HATCH_FILL_ALPHA),
    "diffEditorGutter.insertedLineBackground":
      t("--status-success-background") ?? "",
    "diffEditorGutter.removedLineBackground":
      t("--status-error-background") ?? "",
    "diffEditorOverview.insertedForeground": t("--status-success") ?? "",
    "diffEditorOverview.removedForeground": t("--status-error") ?? "",
    "diffEditor.unchangedRegionBackground": t("--muted") ?? "",
  };
  // Drop empty values so unset tokens fall back to the inherited base theme.
  for (const key of Object.keys(map)) {
    if (!map[key]) delete map[key];
  }
  return map;
}

/** Defines (or re-defines) the kit's two monaco themes from live tokens. A
 *  theme's `base` is a property of the variant, not of the mode active right
 *  now: `ttyx-dark` borrowing the light base would leave monaco's unmapped
 *  defaults (syntax token colors, widget grays) light inside a dark editor. */
export function defineKitThemes(runtime: MonacoRuntime): void {
  const colors = kitThemeColors();
  runtime.editor.defineTheme(KIT_THEME_LIGHT, {
    base: "vs",
    inherit: true,
    rules: [],
    colors,
  });
  runtime.editor.defineTheme(KIT_THEME_DARK, {
    base: "vs-dark",
    inherit: true,
    rules: [],
    colors,
  });
}

const documentObservers = new WeakMap<MonacoRuntime, MutationObserver>();

/** Monaco renders the context view in a shadow root whose host sits *beside*
 *  `.monaco-editor` (outside it with `fixedOverflowWidgets`), so the theme
 *  service's variable rule — scoped to `.monaco-editor, .monaco-diff-editor,
 *  .monaco-component` — never reaches the host, and custom properties only
 *  cross a shadow boundary by inheriting from the host. Re-emitting the same
 *  declarations on the host is what keeps menus opaque in both themes. */
const shadowVarMirrors = new WeakMap<
  MonacoRuntime,
  { style: HTMLStyleElement; observer: MutationObserver }
>();

function syncShadowVarMirror(runtime: MonacoRuntime): void {
  const entry = shadowVarMirrors.get(runtime);
  if (!entry) return;
  const source = document.head.querySelector<HTMLStyleElement>(
    "style.monaco-colors",
  );
  let declarations = "";
  for (const rule of Array.from(source?.sheet?.cssRules ?? [])) {
    if (
      rule instanceof CSSStyleRule &&
      rule.selectorText.includes(".monaco-component") &&
      rule.style.cssText.includes("--vscode-")
    ) {
      declarations = rule.style.cssText;
      break;
    }
  }
  const text = declarations ? `.shadow-root-host { ${declarations} }` : "";
  // Writing only on change keeps the head observer from re-triggering itself.
  if (entry.style.textContent !== text) entry.style.textContent = text;
}

function ensureShadowVarMirror(runtime: MonacoRuntime): void {
  if (shadowVarMirrors.has(runtime) || typeof document === "undefined") return;
  const style = document.createElement("style");
  style.className = "ttyx-monaco-shadow-vars";
  document.head.appendChild(style);
  // The theme service rewrites its `monaco-colors` sheet on every theme
  // change (and creates it on first editor mount, after this runs), so the
  // mirror follows the sheet itself rather than the kit's toggle alone.
  const observer = new MutationObserver(() => syncShadowVarMirror(runtime));
  observer.observe(document.head, {
    childList: true,
    subtree: true,
    characterData: true,
  });
  shadowVarMirrors.set(runtime, { style, observer });
  syncShadowVarMirror(runtime);
}

/**
 * Ensures both kit themes exist and follow the root `.dark` toggles. Called
 * once per resolved runtime; repeated calls are no-ops. Re-defining a theme
 * is supported by monaco, so re-deriving from live tokens on each toggle is
 * how both variants track the kit's color-mix-derived theme changes.
 */
export function ensureKitThemeRuntime(runtime: MonacoRuntime): void {
  knownRuntimes.add(runtime);
  applyTheme(runtime);
  ensureShadowVarMirror(runtime);
  if (documentObservers.has(runtime) || typeof document === "undefined") return;
  const observer = new MutationObserver(() => applyTheme(runtime));
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["class"],
  });
  documentObservers.set(runtime, observer);
}

function applyTheme(runtime: MonacoRuntime): void {
  defineKitThemes(runtime);
  for (const [name, data] of customThemes) {
    runtime.editor.defineTheme(name, data);
  }
  runtime.editor.setTheme(activeThemeName());
  syncShadowVarMirror(runtime);
}

/** Test hook: stop observing so a test runtime can be re-watched. */
export function __resetKitThemeWatchers(...runtimes: MonacoRuntime[]): void {
  for (const runtime of runtimes) {
    const observer = documentObservers.get(runtime);
    if (observer) {
      observer.disconnect();
      documentObservers.delete(runtime);
    }
    const mirror = shadowVarMirrors.get(runtime);
    if (mirror) {
      mirror.observer.disconnect();
      mirror.style.remove();
      shadowVarMirrors.delete(runtime);
    }
    knownRuntimes.delete(runtime);
  }
}

/** Test hook: forget custom themes so tests start from the kit theme alone. */
export function __resetEditorThemesForTests(): void {
  customThemes.clear();
  activeCustomTheme = null;
}
