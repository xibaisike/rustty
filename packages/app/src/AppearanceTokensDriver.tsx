import { useLayoutEffect } from "react";

import {
  useAppearance,
  useExtensionColorThemes,
  useTheme,
  useThemeCatalog,
} from "./theme";
import { resolveActiveVariant, tokensFor } from "./themeResolution";

/**
 * Publishes the active theme's chrome tokens onto the root element (change
 * register-builtin-theme-catalog, design D8): every token of the resolved
 * variant becomes an inline custom property `--<kebab-name>` on
 * `documentElement`, where it wins over the kit's static light/dark blocks.
 * The resolved theme spans the built-in catalog and installed extensions'
 * color themes. When the default/inherited theme is active (or no theme
 * resolves), the effect publishes nothing and its cleanup removes exactly the
 * properties it set, so the kit's static blocks stay authoritative for the
 * default chrome.
 *
 * Runs in a layout effect (pre-paint) and swaps inside the kit's
 * `oc-theme-switching` window, like the kit class toggle (`KitThemeDriver`),
 * so a theme change never cross-fades. Renders nothing — mount it once
 * alongside the app root.
 */
export function AppearanceTokensDriver() {
  const catalog = useThemeCatalog();
  const extensionThemes = useExtensionColorThemes();
  const { theme } = useAppearance();
  const mode = useTheme();

  const themes = catalog.status === "ready" ? catalog.themes : null;
  // Resolution is pure and the catalog's records keep their identity, so this
  // is a stable dependency: a catalog, theme, or mode change each resolve to
  // a different variant object, which is what the effect keys on.
  const variant =
    resolveActiveVariant(
      themes,
      extensionThemes.map((record) => record.record),
      theme,
      mode,
    )?.variant ?? null;

  useLayoutEffect(() => {
    const root = document.documentElement;
    const tokens = variant ? tokensFor(variant) : {};
    const keys = Object.keys(tokens);
    if (keys.length === 0) return;

    root.classList.add("oc-theme-switching");
    for (const key of keys) {
      root.style.setProperty(`--${key}`, tokens[key]);
    }
    const raf = requestAnimationFrame(() =>
      root.classList.remove("oc-theme-switching"),
    );

    return () => {
      cancelAnimationFrame(raf);
      // The next effect (or unmount) owns the suppression window now.
      root.classList.remove("oc-theme-switching");
      // Remove exactly the properties this run published.
      for (const key of keys) {
        root.style.removeProperty(`--${key}`);
      }
    };
  }, [variant]);

  return null;
}
