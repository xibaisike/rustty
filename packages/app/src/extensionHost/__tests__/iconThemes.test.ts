import type { ExtensionScan } from "@ttyx/vscode/browser";
import { describe, expect, test, vi } from "vitest";
import { resolveExtensionPath } from "../extensionAddress";
import {
  contributedIconThemes,
  convertContributedIconTheme,
  loadExtensionIconThemes,
} from "../iconThemes";

const CATPPUCCIN_EXTENSION = {
  identifier: { value: "catppuccin.catppuccin-vsc-icons" },
  extensionLocation: {
    path: "$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0",
  },
  contributes: {
    iconThemes: [
      {
        id: "catppuccin-mocha",
        label: "Catppuccin Mocha",
        path: "./dist/mocha/theme.json",
      },
      {
        id: "catppuccin-latte",
        label: "Catppuccin Latte",
        path: "./dist/latte/theme.json",
      },
    ],
  },
};

const CATPPUCCIN_MANIFEST = {
  file: "_file",
  folder: "_folder",
  folderExpanded: "_folder_open",
  rootFolder: "_root",
  rootFolderExpanded: "_root_open",
  languageIds: {
    typescript: "_typescript",
    javascript: "_javascript",
    notARealLanguage: "_missing",
  },
  fileExtensions: {
    ts: "_explicit_ts",
    json: "_json",
  },
  fileNames: {
    "package.json": "_npm",
  },
  folderNames: {
    src: "_src",
  },
  folderNamesExpanded: {
    src: "_src_open",
  },
  iconDefinitions: {
    _file: { iconPath: "./icons/file.svg" },
    _folder: { iconPath: "./icons/folder.svg" },
    _folder_open: { iconPath: "./icons/folder_open.svg" },
    _root: { iconPath: "./icons/root.svg" },
    _root_open: { iconPath: "./icons/root_open.svg" },
    _typescript: { iconPath: "./icons/typescript.svg" },
    _javascript: { iconPath: "./icons/javascript.svg" },
    _explicit_ts: { iconPath: "./icons/ts.svg" },
    _json: { iconPath: "./icons/json.svg" },
    _npm: { iconPath: "./icons/npm.svg" },
    _src: { iconPath: "./icons/src.svg" },
    _src_open: { iconPath: "./icons/src_open.svg" },
  },
};

describe("contributedIconThemes", () => {
  test("reads icon theme contributions and addresses their manifests", () => {
    expect(contributedIconThemes([CATPPUCCIN_EXTENSION])).toEqual([
      {
        extensionId: "catppuccin.catppuccin-vsc-icons",
        id: "catppuccin-mocha",
        label: "Catppuccin Mocha",
        address: "$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0",
        themePath: ["dist", "mocha", "theme.json"],
        themeUrl:
          "/api/vscode/ext/$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0/dist/mocha/theme.json",
      },
      {
        extensionId: "catppuccin.catppuccin-vsc-icons",
        id: "catppuccin-latte",
        label: "Catppuccin Latte",
        address: "$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0",
        themePath: ["dist", "latte", "theme.json"],
        themeUrl:
          "/api/vscode/ext/$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0/dist/latte/theme.json",
      },
    ]);
  });

  test("uses the reported roots when the scan location is a disk path", () => {
    const scan = {
      authority: "test",
      extensions: [
        {
          id: "acme.icons",
          extensionLocation: { path: "/srv/extensions/acme.icons-1.0.0" },
          contributes: {
            iconThemes: [{ id: "acme", path: "themes/acme.json" }],
          },
        },
        {
          id: "ttyx.builtin",
          extensionLocation: { path: "/app/builtin/ttyx.builtin" },
          contributes: {
            iconThemes: [{ id: "builtin", path: "./themes/builtin.json" }],
          },
        },
      ],
    };
    expect(
      contributedIconThemes(scan.extensions, {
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

  test("skips malformed and unsafe contributions", () => {
    const extensions = [
      null,
      {},
      { contributes: { iconThemes: "nope" } },
      {
        extensionLocation: { path: "$GLOBAL/ext" },
        contributes: {
          iconThemes: [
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
    ];
    expect(contributedIconThemes(extensions)).toEqual([
      {
        extensionId: "$GLOBAL/ext",
        id: "duplicate",
        label: "duplicate",
        address: "$GLOBAL/ext",
        themePath: ["a.json"],
        themeUrl: "/api/vscode/ext/$GLOBAL/ext/a.json",
      },
      {
        extensionId: "$GLOBAL/ext",
        id: "duplicate",
        label: "duplicate",
        address: "$GLOBAL/ext",
        themePath: ["b.json"],
        themeUrl: "/api/vscode/ext/$GLOBAL/ext/b.json",
      },
    ]);
  });
});

describe("resolveExtensionPath", () => {
  test("normalizes paths and resolves parent segments beneath the base", () => {
    expect(resolveExtensionPath("./dist/./icons/../file.svg")).toEqual([
      "dist",
      "file.svg",
    ]);
    expect(resolveExtensionPath("../file.svg", ["themes"])).toEqual([
      "file.svg",
    ]);
  });

  test("refuses paths leaving the extension root", () => {
    expect(resolveExtensionPath("../outside.svg")).toBeNull();
    expect(resolveExtensionPath("/absolute.svg")).toBeNull();
    expect(resolveExtensionPath("C:\\absolute.svg")).toBeNull();
    expect(resolveExtensionPath("icons/with\0nul.svg")).toBeNull();
    expect(resolveExtensionPath("")).toBeNull();
  });
});

describe("convertContributedIconTheme", () => {
  const contribution = contributedIconThemes([CATPPUCCIN_EXTENSION])[0];

  test("converts relative Catppuccin-shaped manifests into app records", () => {
    const record = convertContributedIconTheme(
      contribution,
      CATPPUCCIN_MANIFEST,
    );

    expect(record.id).toBe("catppuccin-mocha");
    expect(record.name).toBe("Catppuccin Mocha");
    expect(record.glyphs._file).toEqual({
      asset: "file.svg",
      url: "/api/vscode/ext/$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0/dist/mocha/icons/file.svg",
    });
    expect(record.glyphs._typescript.url).toBe(
      "/api/vscode/ext/$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0/dist/mocha/icons/typescript.svg",
    );
    expect(record.defaults).toEqual({
      file: "_file",
      folder: "_folder",
      folderExpanded: "_folder_open",
      rootFolder: "_root",
      rootFolderExpanded: "_root_open",
    });
    expect(record.fileNames).toEqual({ "package.json": "_npm" });
    expect(record.fileExtensions).toEqual({
      // Explicit rules win over folded languageIds, and known languageIds fold
      // into every extension they cover.
      ts: "_explicit_ts",
      json: "_json",
      mts: "_typescript",
      cts: "_typescript",
      js: "_javascript",
      mjs: "_javascript",
      cjs: "_javascript",
    });
    expect(record.folderNames).toEqual({ src: "_src" });
    expect(record.folderNamesExpanded).toEqual({ src: "_src_open" });
  });

  test("drops unsafe glyphs, rules and defaults without failing the theme", () => {
    const record = convertContributedIconTheme(contribution, {
      file: "missing",
      folder: "unsafe",
      folderExpanded: "escapes",
      folderNames: { src: "missing" },
      fileNames: { "A.TXT": "a", "a.txt": "b" },
      fileExtensions: { ".TS": "a", ts: "missing" },
      iconDefinitions: {
        a: { iconPath: "./icons/a.svg" },
        b: { iconPath: "./icons/b.svg" },
        missing: { iconPath: 42 },
        unsafe: { iconPath: "../../../outside.svg" },
        escapes: { iconPath: "/etc/passwd" },
        ["__proto__"]: { iconPath: "./icons/proto.svg" },
        constructor: { iconPath: "./icons/constructor.svg" },
      },
    });

    expect(Object.keys(record.glyphs).sort()).toEqual(["a", "b"]);
    expect(record.defaults).toEqual({
      file: null,
      folder: null,
      folderExpanded: null,
      rootFolder: null,
      rootFolderExpanded: null,
    });
    expect(record.fileNames).toEqual({ "a.txt": "a" });
    expect(record.fileExtensions).toEqual({ ts: "a" });
    expect(record.folderNames).toEqual({});
  });

  test("rejects manifests without any usable glyphs", () => {
    expect(() =>
      convertContributedIconTheme(contribution, { iconDefinitions: {} }),
    ).toThrow(/defines no usable glyphs/);
    expect(() => convertContributedIconTheme(contribution, null)).toThrow(
      /not an object/,
    );
  });

  test("folds only languageIds present in the shared table", () => {
    const record = convertContributedIconTheme(contribution, {
      languageIds: {
        markdown: "md",
        polymer: "md",
        unknown: "md",
      },
      iconDefinitions: {
        md: { iconPath: "./icons/md.svg" },
      },
    });
    expect(record.fileExtensions).toEqual({
      md: "md",
      markdown: "md",
      mdown: "md",
      mkd: "md",
    });
  });
});

describe("loadExtensionIconThemes", () => {
  const scan = {
    authority: "test",
    extensions: [CATPPUCCIN_EXTENSION],
  } as unknown as ExtensionScan;

  test("fetches and converts every contribution and skips failures", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/dist/mocha/theme.json")) {
        return new Response(JSON.stringify(CATPPUCCIN_MANIFEST), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response("missing", { status: 404 });
    });
    const log = vi.fn();

    const themes = await loadExtensionIconThemes(scan, {}, { fetch, log });

    expect(themes.map((theme) => theme.id)).toEqual(["catppuccin-mocha"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledWith(
      "/api/vscode/ext/$GLOBAL/catppuccin.catppuccin-vsc-icons-1.26.0/dist/mocha/theme.json",
      { signal: undefined },
    );
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining('catppuccin-latte" answered 404'),
    );
  });

  test("skips a contribution whose fetch or decode throws and isolates themes", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) => {
      const url = String(input);
      if (url.endsWith("/dist/mocha/theme.json")) {
        throw new Error("offline");
      }
      return new Response(
        JSON.stringify({
          iconDefinitions: { file: { iconPath: "./icons/file.svg" } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });
    const log = vi.fn();

    const themes = await loadExtensionIconThemes(scan, {}, { fetch, log });

    expect(themes.map((theme) => theme.id)).toEqual(["catppuccin-latte"]);
    expect(log).toHaveBeenCalledWith(
      expect.stringContaining("could not load: offline"),
    );
  });

  test("dedupes repeated theme ids and does nothing for an empty scan", async () => {
    const duplicated = {
      authority: "test",
      extensions: [
        {
          ...CATPPUCCIN_EXTENSION,
          contributes: {
            iconThemes: [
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
          file: "a",
          fileNames: { [label]: "a" },
          iconDefinitions: { a: { iconPath: "./a.svg" } },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const themes = await loadExtensionIconThemes(duplicated, {}, { fetch });
    expect(themes).toHaveLength(1);
    expect(themes[0].name).toBe("First");
    expect(themes[0].fileNames).toEqual({ first: "a" });

    const unused = vi.fn();
    await expect(
      loadExtensionIconThemes(
        { authority: "test", extensions: [] },
        {},
        {
          fetch: unused,
        },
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
      loadExtensionIconThemes(
        scan,
        {},
        {
          fetch,
          signal: controller.signal,
          log,
        },
      ),
    ).resolves.toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });
});
