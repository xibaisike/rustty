import {
  type IconName,
  type ProductIconGlyph,
  ProductIconProvider,
  type ProductIconResolver,
} from "@ttyx/ui-kit";
import { type ReactNode, useEffect, useMemo } from "react";

import { productIconThemeCss } from "./extensionHost/productIconThemes";
import { PRODUCT_ICON_CODICONS } from "./productIconMapping";
import {
  useExtensionProductIconThemes,
  useResolvedProductIconTheme,
} from "./theme";
import type { ProductIconThemeRecord } from "./utils/themeApi";

const FONT_STYLE_ID = "ttyx-product-icon-theme-fonts";

function productIconGlyph(
  theme: ProductIconThemeRecord,
  name: IconName | undefined,
  codicon?: string,
): ProductIconGlyph | null {
  const candidates = [codicon, name ? PRODUCT_ICON_CODICONS[name] : undefined];
  for (const id of candidates) {
    if (!id || !Object.hasOwn(theme.glyphs, id)) continue;
    const glyph = theme.glyphs[id];
    if (glyph) return glyph;
  }
  return null;
}

/**
 * Injects the `@font-face` rules for every loaded extension product icon theme
 * and resolves the active theme's glyphs for the ui-kit's Icon component.
 */
export function ProductIconThemeDriver({ children }: { children: ReactNode }) {
  const themes = useExtensionProductIconThemes();
  const activeTheme = useResolvedProductIconTheme();

  useEffect(() => {
    const css = productIconThemeCss(themes);
    if (css === "") {
      document.getElementById(FONT_STYLE_ID)?.remove();
      return;
    }
    const style = document.createElement("style");
    style.id = FONT_STYLE_ID;
    style.textContent = css;
    document.head.appendChild(style);
    return () => {
      style.remove();
    };
  }, [themes]);

  const resolver = useMemo<ProductIconResolver | null>(() => {
    if (activeTheme === null) return null;
    return (name, codicon) => productIconGlyph(activeTheme, name, codicon);
  }, [activeTheme]);

  return (
    <ProductIconProvider resolver={resolver}>{children}</ProductIconProvider>
  );
}
