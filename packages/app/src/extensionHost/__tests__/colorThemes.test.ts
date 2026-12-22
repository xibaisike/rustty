import type { ExtensionScan } from "@ttyx/vscode/browser";
import { describe, expect, test, vi } from "vitest";
import {
  contributedColorThemes,
  convertContributedColorTheme,
  loadExtensionColorThemes,
} from "../colorThemes";

const GITHUB_EXTENSION = {
  identifier: { value: "github.github-vscode-theme" },
  extensionLocation: {
    path: "$GLOBAL/github.github-vscode-theme-7.1.0",
  },
  contributes: {
    themes: [
      {
        label: "GitHub Light Default",
        uiTheme: "vs",
        path: "./themes/light-default.json",
      },
      {
        id: "github-dark-default",
        label: "GitHub Dark Default",
        uiTheme: "vs-dark",
        path: "./themes/dark-default.json",
      },
    ],
  },
};

const LIGHT_MANIFEST = {
  name: "GitHub Light Default",
  semanticHighlighting: true,
  colors: {
    "editor.background": "#ffffff",
    "editor.foreground": "#1f2328",
    "terminal.foreground": "#1f2328",
    "terminalCursor.foreground": "#0969da",
    "terminalCursor.background": "#ffffff",
    "terminal.selectionBackground": "#d0d7de",
    "terminal.ansiBlack": "#24292e",
    "terminal.ansiRed": "#cf222e",
    "terminal.ansiGreen": "#116329",
    "terminal.ansiYellow": "#4d2d00",
    "terminal.ansiBlue": "#0969da",
    "terminal.ansiMagenta": "#8250df",
    "terminal.ansiCyan": "#1b7c83",
    "terminal.ansiWhite": "#6e7781",
    "terminal.ansiBrightBlack": "#57606a",
    "terminal.ansiBrightRed": "#a40e26",
    "terminal.ansiBrightGreen": "#1a7f37",
    "terminal.ansiBrightYellow": "#633c01",
    "terminal.ansiBrightBlue": "#218bff",
    "terminal.ansiBrightMagenta": "#a475f9",
    "terminal.ansiBrightCyan": "#3192aa",
    "terminal.ansiBrightWhite": "#8c959f",
  },
  tokenColors: [
    { scope: "comment", settings: { foreground: "#6e7781" } },
    {
      scope: ["keyword", "storage.type"],
      settings: { foreground: "#cf222e", fontStyle: "bold" },
    },
    { scope: "invalid", settings: {} },
    { settings: { foreground: "#123456" } },
    { scope: "meta", settings: { background: "#f6f8fa" } },
  ],
};

describe("contributedColorThemes", () => {
  test("reads color theme contributions and addresses their manifests", () => {
    expect(contributedColorThemes([GITHUB_EXTENSION])).toEqual([
      {
        extensionId: "github.github-vscode-theme",
        id: "github-light-default",
        label: "GitHub Light Default",
        uiTheme: "vs",
        address: "$GLOBAL/github.github-vscode-theme-7.1.0",
        themeUrl:
          "/api/vscode/ext/$GLOBAL/github.github-vscode-theme-7.1.0/themes/light-default.json",
      },
      {
        extensionId: "github.github-vscode-theme",
        id: "github-dark-default",
        label: "GitHub Dark Default",
        uiTheme: "vs-dark",
        address: "$GLOBAL/github.github-vscode-theme-7.1.0",
        themeUrl:
          "/api/vscode/ext/$GLOBAL/github.github-vscode-theme-7.1.0/themes/dark-default.json",
      },
    ]);
  });

  test("uses the reported roots when the scan location is a disk path", () => {
    const scan = {
      extensions: [
        {
          id: "acme.theme",
          extensionLocation: { path: "/srv/extensions/acme.theme-1.0.0" },
          contributes: {
            themes: [
              { label: "Acme", uiTheme: "vs", path: "themes/acme.json" },
            ],
          },
        },
      ],
    };
    expect(
      contributedColorThemes(scan.extensions, {
        extensionsRoot: "/srv/extensions",
      }),
    ).toMatchObject([
      {
        id: "acme",
        label: "Acme",
        address: "$GLOBAL/acme.theme-1.0.0",
        themeUrl: "/api/vscode/ext/$GLOBAL/acme.theme-1.0.0/themes/acme.json",
      },
    ]);
  });

  test("skips malformed and unsafe contributions", () => {
    const extensions = [
      null,
      {},
      { contributes: { themes: "nope" } },
      {
        extensionLocation: { path: "$GLOBAL/ext" },
        contributes: {
          themes: [
            null,
            { label: "", path: "theme.json" },
            { label: "No path", path: "  " },
            { label: "Escapes", path: "../outside/theme.json" },
            { label: "Absolute", path: "/etc/theme.json" },
            { label: "Unsafe id", id: "../nope", path: "b.json" },
          ],
        },
      },
    ];
    expect(contributedColorThemes(extensions)).toEqual([]);
  });

  test("defaults an unrecognized uiTheme to the light variant", () => {
    const extensions = [
      {
        extensionLocation: { path: "$GLOBAL/ext" },
        contributes: {
          themes: [
            { label: "Bad uiTheme", uiTheme: "inverted", path: "a.json" },
          ],
        },
      },
    ];
    expect(contributedColorThemes(extensions)).toMatchObject([
      { id: "bad-uitheme", label: "Bad uiTheme", uiTheme: "vs" },
    ]);
  });
});

describe("convertContributedColorTheme", () => {
  const contribution = contributedColorThemes([GITHUB_EXTENSION])[0];

  test("converts a light GitHub-shaped manifest into the app records", () => {
    const converted = convertContributedColorTheme(
      contribution,
      LIGHT_MANIFEST,
    );

    expect(converted.record.id).toBe("github-light-default");
    expect(converted.record.name).toBe("GitHub Light Default");
    expect(converted.record.variants.light).not.toBeNull();
    expect(converted.record.variants.dark).toBeNull();
    expect(converted.editorThemeName).toBe("ttyx-ext-github-light-default");

    const variant = converted.record.variants.light;
    if (!variant) throw new Error("expected a light variant");
    // No `terminal.background` in the manifest: the palette borrows the editor's.
    expect(variant.terminal.background).toBe("#ffffff");
    expect(variant.terminal.foreground).toBe("#1f2328");
    expect(variant.terminal.cursor).toBe("#0969da");
    expect(variant.terminal.selection).toBe("#d0d7de");
    expect(variant.terminal.ansi).toHaveLength(16);
    expect(variant.terminal.ansi[0]).toBe("#24292e");
    expect(variant.terminal.ansi[15]).toBe("#8c959f");

    // Chrome tokens are derived from the colors, keyed without the `--`.
    expect(variant.tokens?.background).toBe("#ffffff");
    expect(variant.tokens?.foreground).toBe("#1f2328");
    expect(variant.inheritsDefaults).toBe(false);
    expect(variant.editorTheme).toBe("ttyx-ext-github-light-default");

    // The monaco theme carries the syntax rules and the raw color map.
    expect(converted.editorTheme.base).toBe("vs");
    expect(converted.editorTheme.rules).toEqual([
      { token: "comment", foreground: "#6e7781" },
      {
        token: "keyword,storage.type",
        foreground: "#cf222e",
        fontStyle: "bold",
      },
      { token: "meta", background: "#f6f8fa" },
    ]);
    expect(converted.editorTheme.colors["editor.background"]).toBe("#ffffff");
  });

  test("maps dark and high-contrast uiThemes to their variants and bases", () => {
    const dark = contributedColorThemes([GITHUB_EXTENSION])[1];
    const converted = convertContributedColorTheme(dark, {
      colors: {
        "editor.background": "#0d1117",
        "editor.foreground": "#c9d1d9",
      },
    });
    expect(converted.record.variants.dark).not.toBeNull();
    expect(converted.record.variants.light).toBeNull();
    expect(converted.editorTheme.base).toBe("vs-dark");

    const hc = convertContributedColorTheme(
      { ...dark, id: "github-dark-hc", uiTheme: "hc-black" },
      { colors: { "editor.background": "#000000" } },
    );
    expect(hc.record.variants.dark).not.toBeNull();
    expect(hc.editorTheme.base).toBe("hc-black");
  });

  test("prefers an explicit terminal.background over the editor's", () => {
    const converted = convertContributedColorTheme(contribution, {
      colors: {
        "editor.background": "#ffffff",
        "terminal.background": "#0a0a0a",
      },
    });
    expect(converted.record.variants.light?.terminal.background).toBe(
      "#0a0a0a",
    );
  });

  test("expands hex shorthand colors monaco cannot parse", () => {
    const converted = convertContributedColorTheme(contribution, {
      colors: { "editor.background": "#fff", "editor.foreground": "#000" },
      tokenColors: [
        { scope: "comment", settings: { foreground: "#fff" } },
        { scope: "keyword", settings: { background: "#ffff" } },
      ],
    });
    expect(converted.editorTheme.rules).toEqual([
      { token: "comment", foreground: "#ffffff" },
      { token: "keyword", background: "#ffffffff" },
    ]);
    // Monaco also feeds `editor.foreground`/`editor.background` from the color
    // map into its token table, so the map must be normalized too.
    expect(converted.editorTheme.colors["editor.background"]).toBe("#ffffff");
    expect(converted.editorTheme.colors["editor.foreground"]).toBe("#000000");
    expect(converted.record.variants.light?.terminal.background).toBe(
      "#ffffff",
    );
    expect(converted.record.variants.light?.tokens?.background).toBe("#ffffff");
  });

  test("rejects non-object manifests", () => {
    expect(() => convertContributedColorTheme(contribution, null)).toThrow(
      /not an object/,
    );
  });
});

describe("loadExtensionColorThemes", () => {
  const scan = {
    authority: "test",
    extensions: [GITHUB_EXTENSION],
  } as unknown as ExtensionScan;

  test("fetches and converts every contribution and skips failures", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/themes/light-default.json")) {
        return new Response(JSON.stringify(LIGHT_MANIFEST), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("missing", { status: 404 });
    });
    const log = vi.fn();

    const themes = await loadExtensionColorThemes(scan, {}, { fetch, log });

    expect(themes.map((theme) => theme.record.id)).toEqual([
      "github-light-default",
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('github-dark-default" answered 404'),
    );
  });

  test("skips a contribution whose fetch or decode throws and isolates themes", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/themes/light-default.json")) {
        throw new Error("offline");
      }
      return new Response(JSON.stringify(LIGHT_MANIFEST), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    const log = vi.fn();

    const themes = await loadExtensionColorThemes(scan, {}, { fetch, log });

    expect(themes.map((theme) => theme.record.id)).toEqual([
      "github-dark-default",
    ]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("could not load: offline"),
    );
  });

  test("dedupes repeated theme ids and does nothing for an empty scan", async () => {
    const duplicated = {
      authority: "test",
      extensions: [
        {
          ...GITHUB_EXTENSION,
          contributes: {
            themes: [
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
          name: label,
          colors: { "editor.background": "#fff" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const themes = await loadExtensionColorThemes(duplicated, {}, { fetch });
    expect(themes).toHaveLength(1);
    expect(themes[0].record.name).toBe("First");

    const unused = vi.fn();
    await expect(
      loadExtensionColorThemes(
        { authority: "test", extensions: [] },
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
      loadExtensionColorThemes(
        scan,
        {},
        { fetch, signal: controller.signal, log },
      ),
    ).resolves.toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});
