import { registerEditorTheme, setActiveEditorTheme } from "@ttyx/ui-kit/monaco";
import { useLayoutEffect } from "react";

import {
  useAppearance,
  useExtensionColorThemes,
  useTheme,
  useThemeCatalog,
} from "./theme";
import { resolveActiveVariant } from "./themeResolution";

/**
 * Registers the installed extensions' color themes with monaco and keeps the
 * editor's active theme on the resolved selection (design: extension color
 * themes repaint the code editor's syntax highlighting). The kit's own theme
 * (`ttyx-light`/`ttyx-dark`) stays active whenever the resolved theme is a
 * built-in one or none resolves, and the extension themes are registered
 * before any editor mounts so the selection applies as soon as one does.
 *
 * Runs in a layout effect (pre-paint) and renders nothing — mount it once
 * alongside the app root.
 */
export function EditorThemeDriver() {
  const catalog = useThemeCatalog();
  const extensionThemes = useExtensionColorThemes();
  const { theme } = useAppearance();
  const mode = useTheme();

  useLayoutEffect(() => {
    for (const extension of extensionThemes) {
      registerEditorTheme(extension.editorThemeName, extension.editorTheme);
    }
    const themes = catalog.status === "ready" ? catalog.themes : null;
    const active = resolveActiveVariant(
      themes,
      extensionThemes.map((record) => record.record),
      theme,
      mode,
    );
    // Only an extension variant that actually rendered (not a fallback to the
    // default theme) repaints the editor; a dark-only extension theme in light
    // mode keeps the kit theme.
    const extension = active
      ? extensionThemes.find(
          (candidate) =>
            candidate.record.variants.light === active.variant ||
            candidate.record.variants.dark === active.variant,
        )
      : undefined;
    setActiveEditorTheme(extension?.editorThemeName ?? null);
  }, [catalog, extensionThemes, theme, mode]);

  return null;
}
