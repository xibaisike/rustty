import type { ExtensionScan } from "@ttyx/vscode/browser";
import { describe, expect, test, vi } from "vitest";

import {
  contributedProductIconThemes,
  convertContributedProductIconTheme,
  loadExtensionProductIconThemes,
  parseFontCharacter,
  productIconThemeCss,
} from "../productIconThemes";

const CARBON_EXTENSION = {
  identifier: { value: "antfu.icons-carbon" },
  extensionLocation: {
    path: "$GLOBAL/antfu.icons-carbon-0.1.0",
  },
  contributes: {
    productIconThemes: [
      {
        id: "icons-carbon",
        label: "Carbon Icons",
        path: "./icons-carbon.json",
      },
    ],
  },
};

const CARBON_MANIFEST = {
  fonts: [
    {
      id: "icons-carbon",
      src: [{ path: "./icons-carbon.woff", format: "woff" }],
      weight: "normal",
      style: "normal",
    },
  ],
  iconDefinitions: {
    account: { fontCharacter: "\\e000" },
    files: { fontCharacter: "\\e001" },
  },
};

describe("contributedProductIconThemes", () => {
  test("reads product icon theme contributions and addresses their manifests", () => {
    expect(contributedProductIconThemes([CARBON_EXTENSION])).toEqual([
      {
        extensionId: "antfu.icons-carbon",
        id: "icons-carbon",
        label: "Carbon Icons",
        address: "$GLOBAL/antfu.icons-carbon-0.1.0",
        themePath: ["icons-carbon.json"],
        themeUrl:
          "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.json",
      },
    ]);
  });

  test("uses the reported roots and falls back to the id for a missing label", () => {
    const scan = {
      authority: "test",
      extensions: [
        {
          id: "acme.icons",
          extensionLocation: { path: "/srv/extensions/acme.icons-1.0.0" },
          contributes: {
            productIconThemes: [{ id: "acme", path: "themes/acme.json" }],
          },
        },
        {
          id: "ttyx.builtin",
          extensionLocation: { path: "/app/builtin/ttyx.builtin" },
          contributes: {
            productIconThemes: [
              { id: "builtin", path: "./themes/builtin.json" },
            ],
          },
        },
      ],
    };
    expect(
      contributedProductIconThemes(scan.extensions, {
        extensionsRoot: "/srv/extensions",
        builtinRoot: "/app/builtin",
      }),
    ).toMatchObject([
      {
        id: "acme",
        label: "acme",
        address: "$GLOBAL/acme.icons-1.0.0",
        themeUrl: "/api/vscode/ext/$GLOBAL/acme.icons-1.0.0/themes/acme.json",
      },
      {
        id: "builtin",
        label: "builtin",
        address: "$BUILTIN/ttyx.builtin",
        themeUrl: "/api/vscode/ext/$BUILTIN/ttyx.builtin/themes/builtin.json",
      },
    ]);
  });

  test("skips malformed, unsafe and address-less contributions", () => {
    const extensions = [
      null,
      {},
      { contributes: { productIconThemes: "nope" } },
      {
        extensionLocation: { path: "$GLOBAL/ext" },
        contributes: {
          productIconThemes: [
            null,
            { id: "", path: "theme.json" },
            { id: "missing-path", path: "  " },
            { id: "escapes", path: "../outside/theme.json" },
            { id: "absolute", path: "/etc/theme.json" },
            { id: "duplicate", path: "./a.json" },
            { id: "duplicate", path: "./b.json" },
          ],
        },
      },
      {
        contributes: {
          productIconThemes: [{ id: "no-address", path: "./theme.json" }],
        },
      },
    ];
    expect(
      contributedProductIconThemes(extensions).map((item) => ({
        id: item.id,
        themeUrl: item.themeUrl,
      })),
    ).toEqual([
      {
        id: "duplicate",
        themeUrl: "/api/vscode/ext/$GLOBAL/ext/a.json",
      },
      {
        id: "duplicate",
        themeUrl: "/api/vscode/ext/$GLOBAL/ext/b.json",
      },
    ]);
  });
});

describe("parseFontCharacter", () => {
  test("accepts VS Code escape forms and one literal character", () => {
    const character = String.fromCodePoint(0xe000);
    expect(parseFontCharacter("\\e000")).toBe(character);
    expect(parseFontCharacter(" \\e000 ")).toBe(character);
    expect(parseFontCharacter("\\uE000")).toBe(character);
    expect(parseFontCharacter("\\u{e000}")).toBe(character);
    expect(parseFontCharacter("\\U0000E000")).toBe(character);
    expect(parseFontCharacter("U+E000")).toBe(character);
    expect(parseFontCharacter("u+e000")).toBe(character);
    expect(parseFontCharacter("★")).toBe("★");
  });

  test("rejects malformed, control, surrogate and out-of-range values", () => {
    for (const value of [
      "",
      "  ",
      "ab",
      "\\",
      "\\u{}",
      "\\u0000",
      "\\u001f",
      "\\uD800",
      "\\U00110000",
      "\\e000\\e001",
      42,
      null,
      undefined,
    ]) {
      expect(parseFontCharacter(value), String(value)).toBeNull();
    }
  });
});

describe("convertContributedProductIconTheme", () => {
  const contribution = contributedProductIconThemes([CARBON_EXTENSION])[0]!;

  test("converts a Carbon-shaped manifest with its woff font and glyphs", () => {
    const record = convertContributedProductIconTheme(
      contribution,
      CARBON_MANIFEST,
    );

    expect(record.id).toBe("icons-carbon");
    expect(record.name).toBe("Carbon Icons");
    expect(record.fonts).toHaveLength(1);
    const font = record.fonts[0]!;
    expect(font.family).toMatch(/^ttyx-product-icon-/);
    expect(font.sources).toEqual([
      {
        url: "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.woff",
        format: "woff",
      },
    ]);
    expect(font.weight).toBe("normal");
    expect(font.style).toBe("normal");
    expect(record.glyphs).toEqual({
      account: {
        character: String.fromCodePoint(0xe000),
        fontFamily: font.family,
        fontWeight: "normal",
        fontStyle: "normal",
      },
      files: {
        character: String.fromCodePoint(0xe001),
        fontFamily: font.family,
        fontWeight: "normal",
        fontStyle: "normal",
      },
    });
  });

  test("resolves font sources relative to a nested manifest directory", () => {
    const nested = contributedProductIconThemes([
      {
        ...CARBON_EXTENSION,
        contributes: {
          productIconThemes: [
            {
              id: "icons-carbon",
              label: "Carbon Icons",
              path: "./themes/carbon/icons-carbon.json",
            },
          ],
        },
      },
    ])[0]!;
    const record = convertContributedProductIconTheme(nested, {
      fonts: [
        {
          id: "carbon",
          src: [{ path: "./fonts/carbon.woff2" }],
          weight: "bold",
          style: "italic",
        },
      ],
      iconDefinitions: {
        files: { fontCharacter: "\\e001" },
      },
    });

    expect(record.fonts[0]).toMatchObject({
      sources: [
        {
          url: "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/themes/carbon/fonts/carbon.woff2",
          format: "woff2",
        },
      ],
      weight: "bold",
      style: "italic",
    });
  });

  test("normalizes format aliases, infers extensions and selects explicit fonts", () => {
    const record = convertContributedProductIconTheme(contribution, {
      fonts: [
        {
          id: "primary",
          src: [
            { path: "./a.ttf", format: "truetype" },
            { path: "./b.otf", format: "opentype" },
            { path: "./c.woff" },
            { path: "./d.woff2", format: "woff2" },
          ],
          weight: "600",
          style: "oblique",
        },
        {
          id: "explicit",
          src: [{ path: "./e.ttf" }],
          weight: "invalid",
          style: "invalid",
        },
      ],
      iconDefinitions: {
        account: { fontCharacter: "\\e000" },
        files: { fontCharacter: "\\e001", fontId: "explicit" },
      },
    });

    expect(record.fonts).toHaveLength(2);
    expect(record.fonts[0]!.sources.map((source) => source.format)).toEqual([
      "truetype",
      "opentype",
      "woff",
      "woff2",
    ]);
    expect(record.fonts[0]!.weight).toBe("600");
    expect(record.fonts[0]!.style).toBe("oblique");
    expect(record.fonts[1]).toMatchObject({
      weight: "normal",
      style: "normal",
      sources: [{ format: "truetype" }],
    });
    expect(record.glyphs.account!.fontFamily).toBe(record.fonts[0]!.family);
    expect(record.glyphs.files!.fontFamily).toBe(record.fonts[1]!.family);
  });

  test("drops unsafe font sources, unsafe glyph keys and malformed glyphs", () => {
    const record = convertContributedProductIconTheme(contribution, {
      fonts: [
        { id: "empty", src: [{ path: "../../outside.woff" }] },
        { id: "bad-format", src: [{ path: "./font.eot", format: "eot" }] },
        { id: "safe", src: [{ path: "./ok.woff", format: "woff" }] },
        { id: "safe", src: [{ path: "./duplicate.woff", format: "woff" }] },
      ],
      iconDefinitions: {
        ok: { fontCharacter: "\\e000" },
        unknownFont: { fontCharacter: "\\e001", fontId: "gone" },
        missingChar: {},
        controlChar: { fontCharacter: "\\u0000" },
        ["__proto__"]: { fontCharacter: "\\e002" },
        constructor: { fontCharacter: "\\e003" },
        list: { fontCharacter: "\\e004" },
        number: { fontCharacter: 42 },
      },
    });

    expect(record.fonts).toHaveLength(1);
    expect(record.fonts[0]!.sources).toHaveLength(1);
    expect(record.fonts[0]!.sources[0]!.url.endsWith("/ok.woff")).toBe(true);
    expect(Object.keys(record.glyphs).sort()).toEqual(["list", "ok"]);
  });

  test("rejects manifests without usable fonts or glyphs", () => {
    expect(() =>
      convertContributedProductIconTheme(contribution, null),
    ).toThrow(/not an object/);
    expect(() =>
      convertContributedProductIconTheme(contribution, {
        fonts: [],
        iconDefinitions: { a: { fontCharacter: "\\e000" } },
      }),
    ).toThrow(/defines no usable fonts/);
    expect(() =>
      convertContributedProductIconTheme(contribution, {
        fonts: [
          {
            id: "font",
            src: [{ path: "../outside.woff", format: "woff" }],
          },
        ],
        iconDefinitions: { a: { fontCharacter: "\\e000" } },
      }),
    ).toThrow(/defines no usable fonts/);
    expect(() =>
      convertContributedProductIconTheme(contribution, {
        fonts: CARBON_MANIFEST.fonts,
        iconDefinitions: { a: { fontCharacter: "\\u0000" } },
      }),
    ).toThrow(/defines no usable glyphs/);
  });
});

describe("productIconThemeCss", () => {
  test("emits one @font-face rule per font and escapes CSS strings", () => {
    const css = productIconThemeCss([
      {
        id: "a",
        name: "A",
        fonts: [
          {
            family: 'family "quoted" \\name\nnext',
            sources: [
              {
                url: 'url "quoted" \\path\nnext',
                format: "woff",
              },
            ],
            weight: "600",
            style: "italic",
          },
          {
            family: "unused",
            sources: [],
            weight: "normal",
            style: "normal",
          },
        ],
        glyphs: {},
      },
    ]);

    expect(css).toBe(
      '@font-face{font-family:"family \\"quoted\\" \\\\name\\a next";src:url("url \\"quoted\\" \\\\path\\a next") format("woff");font-weight:600;font-style:italic;font-display:block;}',
    );
  });

  test("is empty when there are no themes or no sources", () => {
    expect(productIconThemeCss([])).toBe("");
    expect(
      productIconThemeCss([
        {
          id: "a",
          name: "A",
          fonts: [
            {
              family: "fam",
              sources: [],
              weight: "normal",
              style: "normal",
            },
          ],
          glyphs: {},
        },
      ]),
    ).toBe("");
  });
});

describe("loadExtensionProductIconThemes", () => {
  const scan = {
    authority: "test",
    extensions: [CARBON_EXTENSION],
  } as unknown as ExtensionScan;

  test("fetches and converts contributions and skips failures", async () => {
    const failing = {
      ...CARBON_EXTENSION,
      identifier: { value: "acme.broken" },
      contributes: {
        productIconThemes: [
          {
            id: "broken",
            label: "Broken",
            path: "./broken.json",
          },
        ],
      },
    };
    const multi = {
      ...scan,
      extensions: [CARBON_EXTENSION, failing],
    } as unknown as ExtensionScan;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/icons-carbon.json")) {
        return new Response(JSON.stringify(CARBON_MANIFEST), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("missing", { status: 404 });
    });
    const log = vi.fn();

    const themes = await loadExtensionProductIconThemes(
      multi,
      {},
      { fetch, log },
    );

    expect(themes.map((theme) => theme.id)).toEqual(["icons-carbon"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith(
      "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.json",
      { signal: undefined },
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('product icon theme "broken" answered 404'),
    );
  });

  test("skips fetch and decode failures without isolating other themes", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/icons-carbon.json")) {
        throw new Error("offline");
      }
      return new Response(JSON.stringify(CARBON_MANIFEST), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const extension = {
      ...CARBON_EXTENSION,
      contributes: {
        productIconThemes: [
          { id: "first", path: "./icons-carbon.json" },
          { id: "second", path: "./other.json" },
        ],
      },
    };
    const duplicated = {
      authority: "test",
      extensions: [extension],
    } as unknown as ExtensionScan;
    const log = vi.fn();

    const themes = await loadExtensionProductIconThemes(
      duplicated,
      {},
      { fetch, log },
    );

    expect(themes.map((theme) => theme.id)).toEqual(["second"]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("could not load: offline"),
    );
  });

  test("dedupes theme ids and does nothing for an empty scan", async () => {
    const duplicated = {
      authority: "test",
      extensions: [
        {
          ...CARBON_EXTENSION,
          contributes: {
            productIconThemes: [
              { id: "same", label: "First", path: "./one.json" },
              { id: "same", label: "Second", path: "./two.json" },
            ],
          },
        },
      ],
    } as unknown as ExtensionScan;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const label = String(input).endsWith("/one.json") ? "First" : "Second";
      return new Response(
        JSON.stringify({
          fonts: [
            {
              id: "font",
              src: [{ path: "./font.woff", format: "woff" }],
            },
          ],
          iconDefinitions: { files: { fontCharacter: "\\e000" } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const themes = await loadExtensionProductIconThemes(
      duplicated,
      {},
      { fetch },
    );
    expect(themes).toHaveLength(1);
    expect(themes[0]!.name).toBe("First");

    const unused = vi.fn<typeof globalThis.fetch>();
    await expect(
      loadExtensionProductIconThemes(
        { authority: "test", extensions: [] } as unknown as ExtensionScan,
        {},
        { fetch: unused },
      ),
    ).resolves.toEqual([]);
    expect(unused).not.toHaveBeenCalled();
  });

  test("stops reporting an aborted load as an error", async () => {
    const controller = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      controller.abort();
      throw new DOMException("aborted", "AbortError");
    });
    const log = vi.fn();

    await expect(
      loadExtensionProductIconThemes(
        scan,
        {},
        { fetch, signal: controller.signal, log },
      ),
    ).resolves.toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});
