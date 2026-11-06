import { useLayoutEffect } from "react";

import { useTerminalPalette } from "./theme";

/**
 * The terminal palette's own colours, published to the app root for the CSS.
 *
 * xterm needs RGB values, not custom properties, so the palettes live in JS
 * (resolved from the theme catalog — see `src/themeResolution.ts`) and the
 * shell cannot reach them from a stylesheet. The one place the app does need
 * them in CSS is the terminal's box: a row is a whole number of pixels tall
 * and the terminal element keeps its padding, so a fitted grid never covers
 * the last sliver of its container — that band has to be the terminal's
 * colour, not the pane's, or a resize leaves a seam.
 *
 * Published on the root, next to the kit's theme class (`KitThemeDriver`), so
 * every terminal inherits it and a mode or theme change repaints them all at
 * once. Renders nothing — mount it once alongside the app root.
 */
export function TerminalThemeDriver() {
  const palette = useTerminalPalette();

  useLayoutEffect(() => {
    const root = document.documentElement;
    if (palette.background) {
      root.style.setProperty("--ttyd-term-bg", palette.background);
    } else {
      root.style.removeProperty("--ttyd-term-bg");
    }
  }, [palette]);

  return null;
}
