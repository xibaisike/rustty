import type {
  CatalogThemeVariant,
  IconThemeRecord,
  ThemeCatalogPayload,
  ThemeRecord,
} from "../utils/themeApi";

/**
 * A small hand-built catalog for tests (the real one is generated from
 * `build-in/`). Three themes exercise the resolution matrix: the default
 * (inherited chrome, both variants), a dark-only theme, and a two-variant
 * theme with its own tokens; two icon themes exercise expanded-folder
 * presence and absence. Pure data — safe to share statically across the
 * `vi.resetModules()` boundary.
 */

const ansiA = Array.from(
  { length: 16 },
  (_, i) => `#a0a0${i.toString(16).padStart(2, "0")}`,
);
const ansiB = Array.from(
  { length: 16 },
  (_, i) => `#b0b0${i.toString(16).padStart(2, "0")}`,
);
const ansiC = Array.from(
  { length: 16 },
  (_, i) => `#c0c0${i.toString(16).padStart(2, "0")}`,
);

function terminal(
  background: string,
  foreground: string,
  ansi: string[],
): CatalogThemeVariant["terminal"] {
  return {
    background,
    foreground,
    cursor: foreground,
    cursorAccent: background,
    selection: "#405060",
    ansi,
  };
}

// Builders (not shared constants): every payload carries fresh record objects
// so a re-installed catalog never shares identity with a previous one — that
// identity is what the store's resolution caches key on.

const buildDefaultTheme = (): ThemeRecord => ({
  id: "terax-default",
  name: "Terax Default",
  description: "The kit's own appearance.",
  variants: {
    light: {
      editorTheme: "github-light",
      inheritsDefaults: true,
      tokens: null,
      terminal: terminal("#f8f9fa", "#20252b", [...ansiA]),
    },
    dark: {
      editorTheme: "github-dark",
      inheritsDefaults: true,
      tokens: null,
      terminal: terminal("#222222", "#d2d2d2", [...ansiB]),
    },
  },
});

/** Dark-only, like the real dracula: no light variant, its own tokens. */
const buildDarkOnlyTheme = (): ThemeRecord => ({
  id: "dracula",
  name: "Dracula",
  description: "A dark theme.",
  variants: {
    light: null,
    dark: {
      editorTheme: "dracula",
      inheritsDefaults: false,
      tokens: { background: "#282a36", foreground: "#f8f8f2" },
      terminal: terminal("#282a36", "#f8f8f2", [...ansiC]),
    },
  },
});

/** Both variants, self-contained tokens, like catppuccin. */
const buildTwoVariantTheme = (): ThemeRecord => ({
  id: "catppuccin",
  name: "Catppuccin",
  description: "Soothing pastel.",
  variants: {
    light: {
      editorTheme: null,
      inheritsDefaults: false,
      tokens: { background: "#eff1f5", foreground: "#4c4f69" },
      terminal: terminal("#eff1f5", "#4c4f69", [...ansiB]),
    },
    dark: {
      editorTheme: null,
      inheritsDefaults: false,
      tokens: { background: "#181825", foreground: "#cdd6f4" },
      terminal: terminal("#181825", "#cdd6f4", [...ansiC]),
    },
  },
});

/** Icon theme with the full rule set, including expanded-folder rules. */
const buildIconTheme = (): IconThemeRecord => ({
  id: "webstorm",
  name: "Webstorm",
  glyphs: {
    file: { asset: "file.svg" },
    folder: { asset: "folder.svg" },
    "folder-open": { asset: "folder-open.svg" },
    typescript: { asset: "ts.svg" },
    "test-ts": { asset: "test-ts.svg" },
    markdown: { asset: "md.svg" },
    "package-json": { asset: "package-json.svg" },
    "folder-src": { asset: "folder-src.svg" },
    "folder-src-open": { asset: "folder-src-open.svg" },
  },
  defaults: {
    file: "file",
    folder: "folder",
    folderExpanded: "folder-open",
    rootFolder: null,
    rootFolderExpanded: null,
  },
  fileNames: { "package.json": "package-json" },
  fileExtensions: { "spec.ts": "test-ts", ts: "typescript", md: "markdown" },
  folderNames: { src: "folder-src" },
  folderNamesExpanded: { src: "folder-src-open" },
});

/** Outline icon theme without expanded-folder rules, like the real symbols. */
const buildOutlineIconTheme = (): IconThemeRecord => ({
  id: "symbols",
  name: "Symbols",
  glyphs: {
    "file-o": { asset: "file-o.svg" },
    "folder-o": { asset: "folder-o.svg" },
    "ts-o": { asset: "ts-o.svg" },
  },
  defaults: {
    file: "file-o",
    folder: "folder-o",
    folderExpanded: null,
    rootFolder: null,
    rootFolderExpanded: null,
  },
  fileNames: {},
  fileExtensions: { ts: "ts-o" },
  folderNames: {},
  folderNamesExpanded: {},
});

// Snapshot copies for assertions that only read values (deep-compared).
export const TEST_DEFAULT_THEME: ThemeRecord = buildDefaultTheme();
export const TEST_DARK_ONLY_THEME: ThemeRecord = buildDarkOnlyTheme();
export const TEST_TWO_VARIANT_THEME: ThemeRecord = buildTwoVariantTheme();
export const TEST_ICON_THEME: IconThemeRecord = buildIconTheme();
export const TEST_OUTLINE_ICON_THEME: IconThemeRecord = buildOutlineIconTheme();

export function testThemeCatalog(): ThemeCatalogPayload {
  return {
    themes: {
      version: 1,
      defaultThemeId: "terax-default",
      themes: [
        buildDefaultTheme(),
        buildDarkOnlyTheme(),
        buildTwoVariantTheme(),
      ],
    },
    iconThemes: {
      version: 1,
      defaultIconThemeId: "webstorm",
      iconThemes: [buildIconTheme(), buildOutlineIconTheme()],
    },
  };
}
