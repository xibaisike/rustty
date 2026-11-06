import { afterEach, describe, expect, test, vi } from "vitest";

import {
  fetchIconThemeCatalog,
  fetchThemeCatalog,
  fetchThemeCatalogPayload,
  parseIconThemeCatalog,
  parseThemeCatalog,
  ThemeCatalogError,
} from "../themeApi";

/**
 * A minimal but schema-complete pair of catalog payloads. The real catalog is
 * generated from `build-in/`; these fixtures only carry what the guards and
 * the resolution rules look at.
 */

const ANSI_16 = Array.from(
  { length: 16 },
  (_, index) => `#${index.toString(16).padStart(2, "0")}0000`,
);

function terminal(overrides: Record<string, unknown> = {}) {
  return {
    background: "#202020",
    foreground: "#e0e0e0",
    cursor: "#e0e0e0",
    cursorAccent: "#202020",
    selection: "#404040",
    ansi: [...ANSI_16],
    ...overrides,
  };
}

function variant(overrides: Record<string, unknown> = {}) {
  return {
    editorTheme: null,
    inheritsDefaults: false,
    tokens: { background: "#202020", foreground: "#e0e0e0" },
    terminal: terminal(),
    ...overrides,
  };
}

function validThemesPayload() {
  return {
    version: 1,
    defaultThemeId: "terax-default",
    themes: [
      {
        id: "terax-default",
        name: "Terax Default",
        description: null,
        variants: {
          light: variant({ inheritsDefaults: true, tokens: null }),
          dark: variant({ inheritsDefaults: true, tokens: null }),
        },
      },
      {
        id: "dracula",
        name: "Dracula",
        description: "A dark theme.",
        editorTheme: "dracula",
        variants: { light: null, dark: variant() },
      },
    ],
  };
}

function validIconThemesPayload() {
  return {
    version: 1,
    defaultIconThemeId: "webstorm",
    iconThemes: [
      {
        id: "webstorm",
        name: "Webstorm",
        glyphs: {
          file: { asset: "file.svg" },
          folder: { asset: "folder.svg" },
          "folder-open": { asset: "folder-open.svg" },
          typescript: { asset: "ts.svg" },
          "package-json": { asset: "package-json.png" },
        },
        defaults: {
          file: "file",
          folder: "folder",
          folderExpanded: "folder-open",
          rootFolder: null,
          rootFolderExpanded: null,
        },
        fileNames: { "package.json": "package-json" },
        fileExtensions: { ts: "typescript" },
        folderNames: { src: "folder" },
        folderNamesExpanded: {},
      },
    ],
  };
}

afterEach(() => vi.restoreAllMocks());

describe("parseThemeCatalog", () => {
  test("accepts a valid payload, including a null variant and an inherited one", () => {
    const catalog = parseThemeCatalog(validThemesPayload());

    expect(catalog.version).toBe(1);
    expect(catalog.defaultThemeId).toBe("terax-default");
    expect(catalog.themes).toHaveLength(2);
    const [fallback, dracula] = catalog.themes;
    expect(fallback.variants.light?.inheritsDefaults).toBe(true);
    expect(fallback.variants.light?.tokens).toBeNull();
    expect(fallback.variants.dark?.terminal.ansi).toHaveLength(16);
    // A missing variant is explicit null, and the description passes through.
    expect(dracula.variants.light).toBeNull();
    expect(dracula.description).toBe("A dark theme.");
  });

  test("rejects a variant given as an absent key rather than null", () => {
    const payload = validThemesPayload();
    // Dracula's light variant must be present as `null`; dropping the key
    // breaks the contract the client resolves fallbacks against.
    delete (payload.themes[1].variants as Record<string, unknown>).light;

    expect(() => parseThemeCatalog(payload)).toThrow(/malformed/);
  });

  test("rejects a short ANSI table", () => {
    const payload = validThemesPayload();
    const dark = payload.themes[1].variants.dark as {
      terminal: { ansi: string[] };
    };
    dark.terminal.ansi = dark.terminal.ansi.slice(0, 15);

    expect(() => parseThemeCatalog(payload)).toThrow(/malformed/);
  });

  test("rejects tokens on an inheriting variant and vice versa", () => {
    const withTokens = validThemesPayload();
    const inherited = withTokens.themes[0].variants.light as Record<
      string,
      unknown
    >;
    inherited.tokens = { background: "#ffffff" };
    expect(() => parseThemeCatalog(withTokens)).toThrow(/malformed/);

    const withoutTokens = validThemesPayload();
    const selfContained = withoutTokens.themes[1].variants.dark as Record<
      string,
      unknown
    >;
    selfContained.tokens = null;
    expect(() => parseThemeCatalog(withoutTokens)).toThrow(/malformed/);
  });

  test("rejects a theme with no variants at all and a bad version", () => {
    const noVariants = validThemesPayload();
    (noVariants.themes[1] as { variants: unknown }).variants = {
      light: null,
      dark: null,
    };
    expect(() => parseThemeCatalog(noVariants)).toThrow(/malformed/);

    expect(() =>
      parseThemeCatalog({ ...validThemesPayload(), version: 2 }),
    ).toThrow(/malformed/);
    expect(() => parseThemeCatalog(null)).toThrow(/malformed/);
    expect(() => parseThemeCatalog({ version: 1, themes: [] })).toThrow(
      /malformed/,
    );
  });
});

describe("parseIconThemeCatalog", () => {
  test("accepts a valid payload", () => {
    const catalog = parseIconThemeCatalog(validIconThemesPayload());

    expect(catalog.defaultIconThemeId).toBe("webstorm");
    const [theme] = catalog.iconThemes;
    expect(theme.glyphs.typescript).toEqual({ asset: "ts.svg" });
    expect(theme.fileNames["package.json"]).toBe("package-json");
    expect(theme.defaults.rootFolder).toBeNull();
  });

  test("rejects a malformed icon theme", () => {
    // A glyph without its asset filename.
    const missingAsset = validIconThemesPayload();
    (missingAsset.iconThemes[0].glyphs as Record<string, unknown>).file = {};
    expect(() => parseIconThemeCatalog(missingAsset)).toThrow(/malformed/);

    // A rule map whose value is not a glyph id string.
    const badRule = validIconThemesPayload();
    (badRule.iconThemes[0].fileExtensions as Record<string, unknown>).ts = 42;
    expect(() => parseIconThemeCatalog(badRule)).toThrow(/malformed/);

    // The defaults block is required, its entries individually nullable.
    const noDefaults = validIconThemesPayload();
    delete (noDefaults.iconThemes[0] as Record<string, unknown>).defaults;
    expect(() => parseIconThemeCatalog(noDefaults)).toThrow(/malformed/);

    const badDefault = validIconThemesPayload();
    (badDefault.iconThemes[0].defaults as Record<string, unknown>).file = 7;
    expect(() => parseIconThemeCatalog(badDefault)).toThrow(/malformed/);
  });

  test("tolerates absent optional rule maps but not a missing id", () => {
    const payload = validIconThemesPayload();
    const theme = payload.iconThemes[0] as Record<string, unknown>;
    delete theme.folderNamesExpanded;
    const catalog = parseIconThemeCatalog(payload);
    expect(catalog.iconThemes[0].folderNamesExpanded).toEqual({});

    delete theme.id;
    expect(() => parseIconThemeCatalog(payload)).toThrow(/malformed/);
  });
});

describe("fetchers", () => {
  test("fetchThemeCatalogPayload fetches both routes and parses them", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url === "/api/appearance/themes") {
          return new Response(JSON.stringify(validThemesPayload()), {
            status: 200,
          });
        }
        if (url === "/api/appearance/icon-themes") {
          return new Response(JSON.stringify(validIconThemesPayload()), {
            status: 200,
          });
        }
        return new Response("not found", { status: 404 });
      });

    const payload = await fetchThemeCatalogPayload();
    expect(payload.themes.themes).toHaveLength(2);
    expect(payload.iconThemes.iconThemes).toHaveLength(1);
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  test("a 503 with the catalog-unavailable code surfaces as a typed error", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ code: "theme_catalog_unavailable" }), {
        status: 503,
      }),
    );

    const failure = await fetchThemeCatalog().catch((error) => error);
    expect(failure).toBeInstanceOf(ThemeCatalogError);
    expect(failure.status).toBe(503);
    expect(failure.code).toBe("theme_catalog_unavailable");

    await expect(fetchIconThemeCatalog()).rejects.toBeInstanceOf(
      ThemeCatalogError,
    );
  });

  test("a malformed success payload rejects the fetch", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ version: 1, themes: "nope" }), {
        status: 200,
      }),
    );

    await expect(fetchThemeCatalog()).rejects.toThrow(/malformed/);
  });
});
