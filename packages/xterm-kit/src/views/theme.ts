/**
 * theme.ts — the shared appearance seam for the notebook chrome (UIUX.md
 * §5.9 Settings / §5.9.1 Header chrome).
 *
 * Why a module-level external store instead of React state:
 *  - the header's theme toggle and the Settings dialog's Appearance control
 *    must agree on the rendered theme without prop drilling (the dialog is
 *    portaled out of the header's subtree);
 *  - the rendered theme is a document-level fact (`.dark` on
 *    `document.documentElement`, owned by the host app / dev harness), so it
 *    cannot live in notebook document state;
 *  - same style as models/NotebookUIState.ts: cached snapshot identity and a
 *    single `useSyncExternalStore` bridge per consumer.
 *
 * The store NEVER touches the notebook document config: `SettingsDialog`
 * commits `config.theme` through `setConfig` on Save, and a `useEffect`
 * there applies the persisted value to this store. `setTheme("")` means
 * "follow the host": it does not force a class on the document, leaving the
 * host's `.dark` decision intact.
 */

/** Explicit preference (`light` / `dark`) or `""` to follow the host. */
export type ThemeMode = "" | "light" | "dark";

/** The theme actually rendered on the document right now. */
export type ResolvedTheme = "light" | "dark";

function hostTheme(): ResolvedTheme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.classList.contains("dark") ? "dark" : "light";
}

let preference: ThemeMode = "";
let resolved: ResolvedTheme = hostTheme();
const listeners = new Set<() => void>();

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Cached snapshot (primitive): the theme currently applied to the document. */
export function getThemeSnapshot(): ResolvedTheme {
  return resolved;
}

/** The last requested mode, including `""` (follow host) — diagnostics only. */
export function getThemePreference(): ThemeMode {
  return preference;
}

/**
 * Apply an appearance mode.
 *
 * `dark` forces the `.dark` class on; `light` removes it; `""` removes the
 * store's claim and follows whatever class the host set (no forced class).
 * This writes only the root class — never the notebook document.
 */
export function setTheme(mode: ThemeMode): void {
  preference = mode;
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (mode === "dark") root.classList.add("dark");
    else if (mode === "light") root.classList.remove("dark");
  }
  const next = mode === "" ? hostTheme() : mode;
  if (next === resolved) return;
  resolved = next;
  for (const listener of [...listeners]) listener();
}

/**
 * Header convenience: flip light ⇄ dark from the currently rendered theme.
 * When the notebook persists a theme, the mount/config effect has already
 * applied it here, so the toggle flips from the persisted value.
 */
export function toggleTheme(): void {
  setTheme(resolved === "dark" ? "light" : "dark");
}
