import { describe, expect, test } from "vitest";

import {
  defaultTheme,
  FALLBACK_TERMINAL_PALETTES,
  iconAssetUrl,
  iconGlyphUrl,
  mergeIconThemes,
  mergeThemes,
  resolveActiveVariant,
  resolveFileGlyph,
  resolveFolderGlyph,
  resolveIconTheme,
  resolveIconThemeFrom,
  resolveProductIconThemeFrom,
  resolveTheme,
  resolveThemeFrom,
  resolveVariant,
  terminalPaletteFor,
  tokensFor,
} from "../themeResolution";
import type {
  IconThemeCatalog,
  IconThemeRecord,
  ProductIconThemeRecord,
  ThemeCatalog,
  ThemeRecord,
} from "../utils/themeApi";

/** Hand-built catalog fixtures — the real catalog is generated from build-in/. */

const ANSI_A = Array.from(
  { length: 16 },
  (_, index) => `#a${index.toString(16)}0000`,
);
const ANSI_B = Array.from(
  { length: 16 },
  (_, index) => `#b${index.toString(16)}0000`,
);

function variant(overrides: Partial<ThemeRecord["variants"]["dark"]> = {}) {
  return {
    editorTheme: null,
    inheritsDefaults: false,
    tokens: { background: "#111111", foreground: "#eeeeee" },
    terminal: {
      background: "#111111",
      foreground: "#eeeeee",
      cursor: "#eeeeee",
      cursorAccent: "#111111",
      selection: "#333333",
      ansi: [...ANSI_A],
    },
    ...overrides,
  };
}

const DEFAULT_THEME: ThemeRecord = {
  id: "terax-default",
  name: "Terax Default",
  description: null,
  variants: {
    light: variant({
      inheritsDefaults: true,
      tokens: null,
      terminal: {
        background: "#fafafa",
        foreground: "#111111",
        cursor: "#111111",
        cursorAccent: "#fafafa",
        selection: "#dddddd",
        ansi: [...ANSI_B],
      },
    }),
    dark: variant({ inheritsDefaults: true, tokens: null }),
  },
};

/** A dark-only theme, like dracula in the real catalog. */
const DARK_ONLY: ThemeRecord = {
  id: "dracula",
  name: "Dracula",
  description: "A dark theme.",
  variants: { light: null, dark: variant() },
};

const BOTH_VARIANTS: ThemeRecord = {
  id: "catppuccin",
  name: "Catppuccin",
  description: null,
  variants: {
    light: variant({
      terminal: {
        background: "#eff1f5",
        foreground: "#4c4f69",
        cursor: "#dc8a78",
        cursorAccent: "#eff1f5",
        selection: "#cccccc",
        ansi: [...ANSI_B],
      },
    }),
    dark: variant(),
  },
};

const THEME_CATALOG: ThemeCatalog = {
  version: 1,
  defaultThemeId: "terax-default",
  themes: [DEFAULT_THEME, DARK_ONLY, BOTH_VARIANTS],
};

function iconTheme(overrides: Partial<IconThemeRecord> = {}): IconThemeRecord {
  return {
    id: "webstorm",
    name: "Webstorm",
    glyphs: {},
    defaults: {
      file: "file",
      folder: "folder",
      folderExpanded: "folder-open",
      rootFolder: null,
      rootFolderExpanded: null,
    },
    fileNames: { "package.json": "package-json" },
    fileExtensions: { "spec.ts": "test-ts", ts: "typescript" },
    folderNames: { src: "folder-src" },
    folderNamesExpanded: { src: "folder-src-open" },
    ...overrides,
  };
}

const ICON_CATALOG: IconThemeCatalog = {
  version: 1,
  defaultIconThemeId: "webstorm",
  iconThemes: [iconTheme()],
};

describe("extension icon themes", () => {
  const extensionTheme = (
    id = "catppuccin-mocha",
    url = "/api/vscode/ext/$GLOBAL/ext/dist/mocha/icons/file.svg",
  ): IconThemeRecord =>
    iconTheme({
      id,
      name: "Catppuccin Mocha",
      glyphs: {
        file: { asset: "file.svg", url },
      },
      defaults: {
        file: "file",
        folder: null,
        folderExpanded: null,
        rootFolder: null,
        rootFolderExpanded: null,
      },
      fileNames: {},
      fileExtensions: {},
      folderNames: {},
      folderNamesExpanded: {},
    });

  test("uses an extension glyph's resource URL and built-in route otherwise", () => {
    const extension = extensionTheme();
    expect(iconGlyphUrl(extension, "file")).toBe(
      "/api/vscode/ext/$GLOBAL/ext/dist/mocha/icons/file.svg",
    );
    expect(
      iconGlyphUrl(iconTheme({ glyphs: { file: { asset: "f.svg" } } }), "file"),
    ).toBe("/api/appearance/icons/webstorm/file");
    expect(iconGlyphUrl(extension, "missing")).toBeNull();
  });

  test("merges extension themes after built-ins and lets built-ins win collisions", () => {
    const extension = extensionTheme();
    const colliding = extensionTheme("webstorm");
    const merged = mergeIconThemes(ICON_CATALOG, [extension, colliding]);
    expect(merged).toHaveLength(2);
    expect(merged[0]).toBe(ICON_CATALOG.iconThemes[0]);
    expect(merged[1]).toBe(extension);
    expect(mergeIconThemes(null, [extension])).toEqual([extension]);
  });

  test("resolves extension selections even before the built-in catalog lands", () => {
    const extension = extensionTheme();
    expect(resolveIconThemeFrom(null, [extension], "catppuccin-mocha")).toBe(
      extension,
    );
    expect(resolveIconThemeFrom(null, [extension], "webstorm")).toBeNull();
    expect(resolveIconThemeFrom(ICON_CATALOG, [extension], "webstorm")).toBe(
      ICON_CATALOG.iconThemes[0],
    );
    expect(
      resolveIconThemeFrom(ICON_CATALOG, [extension], "catppuccin-mocha"),
    ).toBe(extension);
  });

  test("unknown or withdrawn extension selections fall back to the built-in default", () => {
    expect(resolveIconThemeFrom(ICON_CATALOG, [], "user:gone")?.id).toBe(
      "webstorm",
    );
  });
});

describe("resolveTheme / resolveIconTheme", () => {
  test("an unknown id resolves to the catalog default", () => {
    expect(resolveTheme(THEME_CATALOG, "user:gone").id).toBe("terax-default");
    expect(resolveIconTheme(ICON_CATALOG, "user:gone")?.id).toBe("webstorm");
  });

  test("the catalog's defaultThemeId names the default", () => {
    expect(defaultTheme(THEME_CATALOG).id).toBe("terax-default");
  });
});

describe("extension color themes", () => {
  const extensionTheme = (
    id = "github-dark-default",
    mode: "light" | "dark" = "dark",
  ): ThemeRecord => ({
    id,
    name: id,
    description: null,
    variants: {
      light:
        mode === "light" ? variant({ editorTheme: `ttyx-ext-${id}` }) : null,
      dark: mode === "dark" ? variant({ editorTheme: `ttyx-ext-${id}` }) : null,
    },
  });

  test("merges extension themes after built-ins and lets built-ins win collisions", () => {
    const extension = extensionTheme();
    const colliding = extensionTheme("terax-default", "dark");
    const merged = mergeThemes(THEME_CATALOG, [extension, colliding]);
    expect(merged.map((theme) => theme.id)).toEqual([
      "terax-default",
      "dracula",
      "catppuccin",
      "github-dark-default",
    ]);
    expect(mergeThemes(null, [extension])).toEqual([extension]);
  });

  test("resolves extension selections and falls back to the built-in default", () => {
    const extension = extensionTheme();
    expect(
      resolveThemeFrom(THEME_CATALOG, [extension], "github-dark-default"),
    ).toBe(extension);
    expect(resolveThemeFrom(THEME_CATALOG, [], "user:gone")?.id).toBe(
      "terax-default",
    );
    expect(resolveThemeFrom(null, [extension], "github-dark-default")).toBe(
      extension,
    );
    expect(resolveThemeFrom(null, [], "user:gone")).toBeNull();
  });

  test("resolves the active variant across extensions and modes", () => {
    const extension = extensionTheme();
    const active = resolveActiveVariant(
      THEME_CATALOG,
      [extension],
      "github-dark-default",
      "dark",
    );
    expect(active?.theme).toBe(extension);
    expect(active?.variant).toBe(extension.variants.dark);

    // A dark-only extension theme in light mode resolves the default theme's
    // light variant. The resolved theme stays the extension (the selection),
    // but the variant is the fallback — which is how the editor knows to keep
    // the kit theme rather than the extension's dark syntax.
    const light = resolveActiveVariant(
      THEME_CATALOG,
      [extension],
      "github-dark-default",
      "light",
    );
    expect(light?.theme.id).toBe("github-dark-default");
    expect(light?.variant).toBe(DEFAULT_THEME.variants.light);

    // No catalog and an unmatched selection resolves to null.
    expect(
      resolveActiveVariant(null, [extension], "user:gone", "dark"),
    ).toBeNull();
  });
});

describe("resolveVariant", () => {
  test("a theme with both variants uses its own for each mode", () => {
    expect(resolveVariant(BOTH_VARIANTS, "dark", DEFAULT_THEME)).toBe(
      BOTH_VARIANTS.variants.dark,
    );
    expect(resolveVariant(BOTH_VARIANTS, "light", DEFAULT_THEME)).toBe(
      BOTH_VARIANTS.variants.light,
    );
  });

  test("a dark-only theme in light mode falls back to the DEFAULT theme's light variant", () => {
    const resolved = resolveVariant(DARK_ONLY, "light", DEFAULT_THEME);
    expect(resolved).toBe(DEFAULT_THEME.variants.light);
    // Never a mix: the fallback carries the default theme's terminal too.
    expect(resolved.terminal.background).toBe("#fafafa");
  });

  test("a dark-only theme in dark mode uses its own variant", () => {
    expect(resolveVariant(DARK_ONLY, "dark", DEFAULT_THEME)).toBe(
      DARK_ONLY.variants.dark,
    );
  });
});

describe("tokensFor", () => {
  test("the default/inherited theme publishes an empty token map", () => {
    expect(tokensFor(DEFAULT_THEME.variants.dark!)).toEqual({});
    expect(tokensFor(DEFAULT_THEME.variants.light!)).toEqual({});
  });

  test("a self-contained variant publishes its own tokens", () => {
    expect(tokensFor(DARK_ONLY.variants.dark!)).toEqual({
      background: "#111111",
      foreground: "#eeeeee",
    });
  });
});

describe("terminalPaletteFor", () => {
  test("maps the catalog record onto xterm ITheme keys", () => {
    const palette = terminalPaletteFor(DARK_ONLY.variants.dark!);
    expect(palette).toMatchObject({
      background: "#111111",
      foreground: "#eeeeee",
      cursor: "#eeeeee",
      cursorAccent: "#111111",
      // The catalog's `selection` maps onto xterm's selectionBackground.
      selectionBackground: "#333333",
    });
    // ansi[0..15] → black…white, brightBlack…brightWhite.
    expect(palette.black).toBe(ANSI_A[0]);
    expect(palette.red).toBe(ANSI_A[1]);
    expect(palette.white).toBe(ANSI_A[7]);
    expect(palette.brightBlack).toBe(ANSI_A[8]);
    expect(palette.brightWhite).toBe(ANSI_A[15]);
  });

  test("the no-catalog fallback keeps the legacy resolved default palettes", () => {
    // Dark keeps the legacy dimmed background; light is verbatim.
    expect(FALLBACK_TERMINAL_PALETTES.dark.background).toBe("#222222");
    expect(FALLBACK_TERMINAL_PALETTES.dark.foreground).toBe("#d2d2d2");
    expect(FALLBACK_TERMINAL_PALETTES.light.background).toBe("#f8f9fa");
  });
});

describe("resolveFileGlyph", () => {
  test("an exact file-name rule beats the extension", () => {
    expect(resolveFileGlyph(iconTheme(), "package.json")).toBe("package-json");
    // Case-insensitive, on the base name of a path.
    expect(resolveFileGlyph(iconTheme(), "PACKAGE.JSON")).toBe("package-json");
    expect(resolveFileGlyph(iconTheme(), "src/package.json")).toBe(
      "package-json",
    );
  });

  test("the longest matching extension suffix wins", () => {
    // `spec.ts` beats `ts`.
    expect(resolveFileGlyph(iconTheme(), "alpha.spec.ts")).toBe("test-ts");
    expect(resolveFileGlyph(iconTheme(), "alpha.ts")).toBe("typescript");
    expect(resolveFileGlyph(iconTheme(), "ALPHA.TS")).toBe("typescript");
  });

  test("unmatched names fall back to the theme's default file glyph", () => {
    expect(resolveFileGlyph(iconTheme(), "mystery.bin")).toBe("file");
    expect(resolveFileGlyph(iconTheme(), "no-extension")).toBe("file");
    // A leading dot is not an extension.
    expect(resolveFileGlyph(iconTheme(), ".gitignore")).toBe("file");
    // A theme with no default resolves to null (the caller paints the kit's
    // generic glyph).
    expect(
      resolveFileGlyph(
        iconTheme({ defaults: { ...iconTheme().defaults, file: null } }),
        "mystery.bin",
      ),
    ).toBeNull();
  });
});

describe("resolveFolderGlyph", () => {
  test("collapsed folders use folderNames then the folder default", () => {
    expect(resolveFolderGlyph(iconTheme(), "src", false)).toBe("folder-src");
    expect(resolveFolderGlyph(iconTheme(), "docs", false)).toBe("folder");
    // Case-insensitive, on the base name of a path.
    expect(resolveFolderGlyph(iconTheme(), "packages/SRC", false)).toBe(
      "folder-src",
    );
  });

  test("expanded folders use folderNamesExpanded then the folderExpanded default", () => {
    expect(resolveFolderGlyph(iconTheme(), "src", true)).toBe(
      "folder-src-open",
    );
    expect(resolveFolderGlyph(iconTheme(), "docs", true)).toBe("folder-open");
  });

  test("a theme without expanded rules falls back to the collapsed glyph", () => {
    const collapsedOnly = iconTheme({
      folderNamesExpanded: {},
      defaults: { ...iconTheme().defaults, folderExpanded: null },
    });
    // The named collapsed rule still applies to an expanded row.
    expect(resolveFolderGlyph(collapsedOnly, "src", true)).toBe("folder-src");
    // And the generic expanded row paints the collapsed default.
    expect(resolveFolderGlyph(collapsedOnly, "docs", true)).toBe("folder");
  });
});

describe("iconAssetUrl", () => {
  test("builds the asset route under the app's base path", () => {
    expect(iconAssetUrl("webstorm", "typescript")).toBe(
      "/api/appearance/icons/webstorm/typescript",
    );
    expect(iconAssetUrl("symbols", "folder-go")).toBe(
      "/api/appearance/icons/symbols/folder-go",
    );
  });
});

describe("resolveProductIconThemeFrom", () => {
  const carbon: ProductIconThemeRecord = {
    id: "icons-carbon",
    name: "Carbon Icons",
    fonts: [
      {
        family: "ttyx-product-icon-carbon-0",
        sources: [{ url: "/carbon.woff", format: "woff" }],
        weight: "normal",
        style: "normal",
      },
    ],
    glyphs: {
      files: {
        character: "\ue000",
        fontFamily: "ttyx-product-icon-carbon-0",
        fontWeight: "normal",
        fontStyle: "normal",
      },
    },
  };

  test("selects a loaded extension theme by id", () => {
    expect(resolveProductIconThemeFrom([carbon], "icons-carbon")).toBe(carbon);
  });

  test("the default sentinel and unknown or withdrawn ids resolve to null", () => {
    expect(resolveProductIconThemeFrom([carbon], "default")).toBeNull();
    expect(resolveProductIconThemeFrom([carbon], "gone")).toBeNull();
    expect(resolveProductIconThemeFrom([], "icons-carbon")).toBeNull();
  });
});
