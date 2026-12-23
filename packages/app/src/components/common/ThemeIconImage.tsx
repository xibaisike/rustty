import type { ReactElement, ReactNode } from "react";

import {
  iconAssetUrl,
  iconGlyphUrl,
  resolveFileGlyph,
  resolveFolderGlyph,
} from "../../themeResolution";
import type { IconThemeRecord } from "../../utils/themeApi";

/**
 * Renders one catalog glyph asset (change register-builtin-theme-catalog,
 * design D8): a plain `<img>` of the icon-theme asset route — fixed-color
 * artwork, decoded async, never recolored by CSS. File and folder glyphs are
 * the one place the app paints non-sprite artwork.
 */
export function ThemeIconImage({
  themeId,
  glyphId,
  url,
  className,
}: {
  themeId: string;
  glyphId: string;
  url?: string;
  className?: string;
}) {
  return (
    <img
      src={url ?? iconAssetUrl(themeId, glyphId)}
      width={16}
      height={16}
      alt=""
      decoding="async"
      className={className}
    />
  );
}

/**
 * The file glyph for `name` under the active icon theme: the theme's resolved
 * asset, or `undefined` when there is no usable glyph (no catalog, or the
 * theme declares no default) — callers then let the kit paint its generic
 * sprite glyph, the only place the sprite still paints file glyphs.
 */
export function fileGlyphNode(
  iconTheme: IconThemeRecord | null,
  name: string,
): ReactElement | undefined {
  const glyphId = iconTheme ? resolveFileGlyph(iconTheme, name) : null;
  return renderIcon(iconTheme, glyphId);
}

export function glyphSelector(iconTheme: IconThemeRecord | null, name: string) {
  if (name.startsWith(PREFIX_GLYPH)) {
    return renderIcon(iconTheme, name.slice(PREFIX_GLYPH.length));
  }
  return fileGlyphNode(iconTheme, name);
}

/** The folder glyph for `name`, reflecting its expansion state. */
export function folderGlyphNode(
  iconTheme: IconThemeRecord | null,
  name: string,
  expanded: boolean,
): ReactNode {
  const glyphId = iconTheme
    ? resolveFolderGlyph(iconTheme, name, expanded)
    : null;
  return renderIcon(iconTheme, glyphId);
}

const PREFIX_GLYPH = "glyph:";

function renderIcon(iconTheme: IconThemeRecord | null, glyphId: string | null) {
  if (!iconTheme || !glyphId) return undefined;
  const url = iconGlyphUrl(iconTheme, glyphId);
  if (!url) return undefined;
  return (
    <ThemeIconImage
      themeId={iconTheme.id}
      glyphId={glyphId}
      url={url}
      className="size-3.5"
    />
  );
}
