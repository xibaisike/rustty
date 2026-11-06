// Unit tests for the catalog generator's validation (task 2.3 of
// openspec/changes/register-builtin-theme-catalog). Each failure must name
// the offending theme or icon theme.

import { describe, expect, it } from "vitest";
import {
  convertIconTheme,
  validateCatalog,
} from "../generate-theme-catalog.mjs";

const tokenKeys = ["background", "foreground"];

const terminal16 = {
  ansi: Array(16).fill("#000000"),
  background: "#000000",
  cursor: "#ffffff",
  cursorAccent: "#000000",
  foreground: "#ffffff",
  selection: "#00000010",
};

const themeRecord = () => ({
  description: null,
  id: "fixture",
  name: "Fixture",
  variants: {
    light: null,
    dark: {
      editorTheme: null,
      inheritsDefaults: true,
      terminal: structuredClone(terminal16),
      tokens: null,
    },
  },
});

describe("validateCatalog — themes", () => {
  it("accepts a valid minimal catalog", () => {
    expect(() =>
      validateCatalog({ themes: [themeRecord()], iconThemes: [], tokenKeys }),
    ).not.toThrow();
  });

  it("fails naming the theme when an ANSI entry is removed", () => {
    const bad = themeRecord();
    bad.variants.dark.terminal.ansi = bad.variants.dark.terminal.ansi.slice(
      0,
      15,
    );
    expect(() =>
      validateCatalog({ themes: [bad], iconThemes: [], tokenKeys }),
    ).toThrowError(/theme "fixture"[\s\S]*15 ANSI entries/);
  });

  it("fails naming the theme when the token set misses a kit token", () => {
    const bad = themeRecord();
    bad.variants.dark.inheritsDefaults = false;
    bad.variants.dark.tokens = { background: "#000000" };
    expect(() =>
      validateCatalog({ themes: [bad], iconThemes: [], tokenKeys }),
    ).toThrowError(/theme "fixture"[\s\S]*token set/);
  });

  it("fails naming the theme on duplicate ids", () => {
    expect(() =>
      validateCatalog({
        themes: [themeRecord(), themeRecord()],
        iconThemes: [],
        tokenKeys,
      }),
    ).toThrowError(/duplicate theme id "fixture"/);
  });

  it("fails when variants omit the explicit light/dark keys", () => {
    const bad = themeRecord();
    bad.variants = { dark: bad.variants.dark };
    expect(() =>
      validateCatalog({ themes: [bad], iconThemes: [], tokenKeys }),
    ).toThrowError(/theme "fixture"[\s\S]*"light" and "dark"/);
  });

  it("fails naming the theme when no variant is declared", () => {
    const bad = themeRecord();
    bad.variants = { light: null, dark: null };
    expect(() =>
      validateCatalog({ themes: [bad], iconThemes: [], tokenKeys }),
    ).toThrowError(/theme "fixture"[\s\S]*no appearance variant/);
  });
});

const iconManifest = () => ({
  iconDefinitions: {
    file: { iconPath: "./icons/file.svg" },
    md: { iconPath: "./icons/md.svg" },
  },
  file: "file",
  fileNames: { "README.md": "md" },
  fileExtensions: { ".MD": "md" },
});

const allExist = { exists: () => true, list: () => [] };

describe("convertIconTheme", () => {
  it("converts a manifest: lower-cased rule keys, defaults, glyphs, asset names", () => {
    const { record, assets } = convertIconTheme(
      "fixture-icons",
      iconManifest(),
      allExist,
    );
    expect(record.fileNames).toEqual({ "readme.md": "md" });
    expect(record.fileExtensions).toEqual({ md: "md" });
    expect(record.defaults.file).toBe("file");
    expect(record.defaults.folder).toBeNull();
    expect(record.glyphs).toEqual({
      file: { asset: "file.svg" },
      md: { asset: "md.svg" },
    });
    expect([...assets.keys()].sort()).toEqual(["file.svg", "md.svg"]);
  });

  it("fails naming the icon theme when a fileNames rule targets an undefined glyph", () => {
    const manifest = iconManifest();
    manifest.fileNames.Makefile = "missing-glyph";
    expect(() =>
      convertIconTheme("fixture-icons", manifest, allExist),
    ).toThrowError(
      /icon theme "fixture-icons"[\s\S]*undefined glyph "missing-glyph"/,
    );
  });

  it("fails naming the icon theme when a referenced asset is missing on disk", () => {
    expect(() =>
      convertIconTheme("fixture-icons", iconManifest(), {
        exists: (rel) => rel !== "icons/md.svg",
        list: () => [],
      }),
    ).toThrowError(
      /icon theme "fixture-icons"[\s\S]*glyph "md"[\s\S]*does not exist/,
    );
  });

  it("rejects glyph ids with path segments", () => {
    const manifest = iconManifest();
    manifest.iconDefinitions["../escape"] = { iconPath: "./icons/file.svg" };
    manifest.fileNames.evil = "../oops";
    expect(() =>
      convertIconTheme("fixture-icons", manifest, allExist),
    ).toThrowError(/icon theme "fixture-icons"[\s\S]*must not contain/);
  });

  it("prunes unused definitions with a counted stat", () => {
    const manifest = iconManifest();
    manifest.iconDefinitions.unused = { iconPath: "./icons/unused.svg" };
    const { record, stats } = convertIconTheme("fixture-icons", manifest, {
      exists: () => true,
      list: () => [
        "icons.json",
        "icons/file.svg",
        "icons/md.svg",
        "icons/unused.svg",
      ],
    });
    expect(Object.keys(record.glyphs).sort()).toEqual(["file", "md"]);
    expect(stats.pruned).toEqual(["unused"]);
    expect(stats.orphans).toEqual(["icons/unused.svg"]);
  });
});

describe("convertIconTheme — languageIds fold", () => {
  const langManifest = () => ({
    iconDefinitions: {
      file: { iconPath: "./icons/file.svg" },
      py: { iconPath: "./icons/py.svg" },
      custom: { iconPath: "./icons/custom.svg" },
      g1: { iconPath: "./icons/g1.svg" },
      g2: { iconPath: "./icons/g2.svg" },
    },
    file: "file",
    languageIds: { python: "py" },
  });

  it("folds a language id into missing extension rules", () => {
    const { record, stats } = convertIconTheme(
      "fixture-icons",
      langManifest(),
      allExist,
    );
    expect(record.fileExtensions).toEqual({ py: "py", pyi: "py", pyw: "py" });
    expect(stats.fold).toEqual({ folded: 3, skipped: 0, noFold: 0 });
    expect(record.glyphs.py).toEqual({ asset: "py.svg" });
  });

  it("an explicit fileExtensions rule wins over a fold", () => {
    const manifest = langManifest();
    manifest.fileExtensions = { py: "custom" };
    const { record, stats } = convertIconTheme(
      "fixture-icons",
      manifest,
      allExist,
    );
    expect(record.fileExtensions).toEqual({
      py: "custom",
      pyi: "py",
      pyw: "py",
    });
    expect(stats.fold).toEqual({ folded: 2, skipped: 1, noFold: 0 });
  });

  it("conflicting folds fail naming the theme, the extension, and both language ids", () => {
    const manifest = langManifest();
    manifest.languageIds = { "lang-aaa": "g1", "lang-bbb": "g2" };
    const languageExtensions = { "lang-aaa": ["x"], "lang-bbb": ["x"] };
    expect(() =>
      convertIconTheme("fixture-icons", manifest, allExist, {
        languageExtensions,
      }),
    ).toThrowError(
      /icon theme "fixture-icons"[\s\S]*"lang-aaa" and "lang-bbb"[\s\S]*"x"/,
    );
  });

  it("an unknown language id fails naming it and the theme", () => {
    const manifest = langManifest();
    manifest.languageIds = { klingon: "py" };
    expect(() =>
      convertIconTheme("fixture-icons", manifest, allExist),
    ).toThrowError(
      /icon theme "fixture-icons"[\s\S]*language id "klingon"[\s\S]*LANGUAGE_EXTENSIONS/,
    );
  });

  it("an empty table entry is a counted no-fold, not an error", () => {
    const manifest = langManifest();
    manifest.languageIds = { plaintext: "py", python: "py" };
    const { record, stats } = convertIconTheme(
      "fixture-icons",
      manifest,
      allExist,
    );
    expect(record.fileExtensions).toEqual({ py: "py", pyi: "py", pyw: "py" });
    expect(stats.fold).toEqual({ folded: 3, skipped: 0, noFold: 1 });
  });
});
