import type { Theme } from "../types";

/**
 * Chrome colours are inherited from the design kit's static token blocks
 * (`packages/ui-kit/src/styles/tokens.generated.css`), so `variants.*.colors`
 * stays empty and the catalog generator records this theme as inheriting the
 * kit defaults. The terminal palettes below are the app's original default
 * xterm palettes (formerly `builtin:default` in `src/terminalThemes.ts`).
 */
export const teraxDefault: Theme = {
  id: "terax-default",
  name: "Terax Default",
  description: "Clean neutral greys with a full-color terminal.",
  editorTheme: { dark: "github-dark", light: "github-light" },
  variants: {
    light: {
      terminal: {
        background: "#f8f9fa",
        foreground: "#20252b",
        cursor: "#286c00",
        ansi: [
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
      },
    },
    dark: {
      terminal: {
        background: "#2b2b2b",
        foreground: "#d2d2d2",
        cursor: "#adadad",
        ansi: [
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
      },
    },
  },
};
