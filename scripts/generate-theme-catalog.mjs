#!/usr/bin/env node
// Generates build-in/catalog/ from the built-in theme modules
// (build-in/themes/*.ts) and the VS Code file-icon manifests
// (build-in/icon-themes/<id>/icons.json + artwork).
//
//   node scripts/generate-theme-catalog.mjs          # write build-in/catalog/
//   node scripts/generate-theme-catalog.mjs --check  # fail when the committed
//                                                    # catalog is stale
//
// The catalog format and the derivation/validation rules are specified by
// openspec/changes/register-builtin-theme-catalog/design.md (D1–D5). Chrome
// tokens are derived with the design kit's own math, imported from
// packages/ui-kit/scripts/lib/theme-derivation.mjs.

import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  resolveTheme,
  tokenEntries,
} from "../packages/ui-kit/scripts/lib/theme-derivation.mjs";

export const CATALOG_VERSION = 1;
export const DEFAULT_THEME_ID = "terax-default";
export const DEFAULT_ICON_THEME_ID = "webstorm";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CATALOG_DIR = join("build-in", "catalog");
const ICON_THEMES_DIR = join("build-in", "icon-themes");

// Display names for the shipped icon themes; anything else falls back to a
// capitalized directory name.
const ICON_THEME_NAMES = { webstorm: "WebStorm", symbols: "Symbols" };

// Manifest keys the catalog intentionally does not carry (design D5).
// languageIds is NOT dropped: it is folded into fileExtensions through
// LANGUAGE_EXTENSIONS below (the webstorm manifest carries its common-language
// mappings only there).
const DROPPED_MANIFEST_KEYS = ["hidesExplorerArrows", "rootFolderNames"];

// VS Code language-id -> file extensions (lower-cased, no leading dot), used
// to fold a manifest's languageIds rules into fileExtensions. Every
// languageIds key of every built-in manifest must appear here; an id with no
// sensible extension fold (e.g. polymer targets another language's .html,
// plaintext, git-commit) is an intentional empty list, logged as a no-fold.
export const LANGUAGE_EXTENSIONS = {
  UnityShader: ["shader"],
  UnityUSS: ["uss"],
  UnityUXML: ["uxml"],
  apex: ["cls", "trigger"],
  apiblueprint: ["apib"],
  asm: ["asm", "s"],
  aspnetcorerazor: ["razor"],
  awk: ["awk"],
  bat: ["bat", "cmd"],
  bolt: [],
  c: ["c"],
  cabal: ["cabal"],
  clojure: ["clj", "cljs", "cljc", "edn"],
  cmake: ["cmake"],
  coffeescript: ["coffee", "cson"],
  cpp: ["cpp", "cc", "cxx", "hpp", "hh", "hxx"],
  crystal: ["cr"],
  csharp: ["cs", "csx"],
  css: ["css"],
  csv: ["csv"],
  dart: ["dart"],
  diet: ["dt"],
  dockercompose: [],
  dockerfile: [],
  doctex: ["dtx", "ins"],
  earthfile: [],
  ecr: ["ecr"],
  editorconfig: [],
  ejs: ["ejs"],
  elixir: ["ex", "exs"],
  elm: ["elm"],
  erb: ["erb"],
  erlang: ["erl", "hrl"],
  excel: ["xls", "xlsx"],
  fsharp: ["fs", "fsi", "fsx", "fsscript"],
  func: ["fc", "func"],
  gdresource: ["tres"],
  gdscene: ["tscn", "escn", "scn"],
  gdscript: ["gd"],
  gdshader: ["gdshader"],
  gherkin: ["feature"],
  "git-commit": [],
  "git-rebase": [],
  "github-issues": [],
  "gml-gm81": ["gm81"],
  "gml-gms": ["gms"],
  "gml-gms2": ["gml"],
  "gml-gmx": ["gmx"],
  "gml-yyp": ["yyp"],
  go: ["go"],
  graphql: ["graphql", "gql"],
  groovy: ["groovy", "gvy", "gradle"],
  haml: ["haml"],
  handlebars: ["handlebars", "hbs"],
  haskell: ["hs", "lhs"],
  haxe: ["hx"],
  hlsl: ["hlsl"],
  html: ["html", "htm"],
  hxml: ["hxml"],
  idris: ["idr"],
  ignore: [],
  ini: ["ini"],
  ipkg: ["ipkg"],
  jade: ["jade"],
  java: ["java"],
  javascript: ["js", "mjs", "cjs"],
  javascriptreact: ["jsx"],
  jinja: ["jinja", "jinja2", "j2"],
  json: ["json"],
  julia: ["jl"],
  juliamarkdown: ["jmd"],
  jupyter: ["ipynb"],
  kotlin: ["kt", "kts"],
  "lang-cfml": ["cfml", "cfc", "cfm"],
  latex: ["tex", "ltx", "sty", "cls", "bbx", "cbx", "bib"],
  "latex-expl3": ["dtx", "ins"],
  less: ["less"],
  lidris: ["lidr"],
  liquid: ["liquid"],
  lisp: ["lisp", "lsp", "cl"],
  lua: ["lua"],
  makefile: ["mk", "mak"],
  markdown: ["md", "markdown", "mdown", "mkd"],
  marko: ["marko"],
  mdx: ["mdx"],
  meson: [],
  mjml: ["mjml"],
  "ng-template": [],
  nim: ["nim"],
  nimble: ["nimble"],
  nix: ["nix"],
  nsis: ["nsi", "nsh"],
  nunjucks: ["nunjucks", "njk", "nunjs"],
  "objective-c": ["m"],
  "objective-cpp": ["mm"],
  ocaml: ["ml", "mli"],
  pcd: ["pcd"],
  pdf: ["pdf"],
  perl: ["pl", "pm", "pod", "t"],
  perl6: ["pl6", "pm6", "p6", "raku", "rakumod"],
  php: ["php", "phtml"],
  "pip-requirements": [],
  plaintext: [],
  plsql: ["pls", "plsql", "pks", "pkb"],
  polymer: [],
  postcss: ["pcss", "postcss"],
  powershell: ["ps1", "psm1", "psd1"],
  properties: ["properties", "props"],
  psv: ["psv"],
  pug: ["pug"],
  puppet: ["pp"],
  python: ["py", "pyi", "pyw"],
  r: ["r", "rmd"],
  razor: ["cshtml"],
  rescript: ["res"],
  "rescript-interface": ["resi"],
  rsweave: ["rnw"],
  ruby: ["rb", "gemspec", "rake"],
  rust: ["rs"],
  sass: ["sass"],
  "sass.hover": [],
  sbt: ["sbt"],
  scala: ["scala", "sc"],
  scheme: ["scm", "ss"],
  scss: ["scss"],
  sdl: ["sdl"],
  shaderlab: ["shader"],
  shellscript: ["sh", "bash", "zsh", "ksh"],
  slang: ["slang"],
  slint: ["slint"],
  solidity: ["sol"],
  sql: ["sql"],
  ssh_config: [],
  styl: ["styl"],
  stylus: ["styl"],
  svelte: ["svelte"],
  svg: ["svg"],
  swift: ["swift"],
  terraform: ["tf", "tfvars"],
  testOutput: [],
  tex: ["tex"],
  toml: ["toml"],
  tsv: ["tsv"],
  twig: ["twig"],
  typescript: ["ts", "mts", "cts"],
  typescriptreact: ["tsx"],
  typst: ["typ"],
  "typst-code": [],
  vala: ["vala", "vapi"],
  vb: ["vb"],
  visualforce: ["page", "component"],
  vue: ["vue"],
  "vue-html": [],
  "vue-postcss": [],
  xml: ["xml", "xsd"],
  xquery: ["xq", "xqy", "xquery"],
  xsl: ["xsl", "xslt"],
  yaml: ["yaml", "yml"],
  yml: ["yml"],
};

const RULE_SECTIONS = [
  "fileNames",
  "fileExtensions",
  "folderNames",
  "folderNamesExpanded",
];

// ---------------------------------------------------------------------------
// Sources: bundle the TS theme modules, read the kit presets/token sheet.
// ---------------------------------------------------------------------------

async function loadEsbuild(rootDir) {
  // esbuild is not a root dependency; borrow it from a workspace package.
  for (const anchor of [
    "packages/app/package.json",
    "packages/ui-kit/package.json",
  ]) {
    try {
      const require = createRequire(join(rootDir, anchor));
      const resolved = require.resolve("esbuild");
      const mod = await import(pathToFileURL(resolved).href);
      return mod.default ?? mod;
    } catch {
      // try the next anchor
    }
  }
  throw new Error(
    "could not resolve esbuild from packages/app or packages/ui-kit",
  );
}

async function loadBuiltinThemes(rootDir) {
  const esbuild = await loadEsbuild(rootDir);
  const result = await esbuild.build({
    entryPoints: [join(rootDir, "build-in/themes/index.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
  });
  const bundle = join(
    tmpdir(),
    `ttx-builtin-themes-${process.pid}-${Math.random().toString(36).slice(2)}.mjs`,
  );
  writeFileSync(bundle, result.outputFiles[0].text);
  try {
    const mod = await import(pathToFileURL(bundle).href);
    return mod.listBuiltinThemes();
  } finally {
    rmSync(bundle, { force: true });
  }
}

export function loadKitDefaults(rootDir) {
  const kitDir = join(rootDir, "packages/ui-kit");
  const presets = {
    light: JSON.parse(
      readFileSync(
        join(kitDir, "src/styles/themes/openchamber-light.json"),
        "utf8",
      ),
    ),
    dark: JSON.parse(
      readFileSync(
        join(kitDir, "src/styles/themes/openchamber-dark.json"),
        "utf8",
      ),
    ),
  };
  const css = readFileSync(
    join(kitDir, "src/styles/tokens.generated.css"),
    "utf8",
  );
  const tokenKeys = [
    ...new Set([...css.matchAll(/^ +--([a-z0-9-]+):/gm)].map((m) => m[1])),
  ].sort();
  return { presets, tokenKeys };
}

// ---------------------------------------------------------------------------
// Themes: map build-in colors onto the kit derivation input (design D3),
// compose terminal palettes (design D4 + the legacy background dim).
// ---------------------------------------------------------------------------

// Build the derivation input for one variant: the theme's colors override the
// kit preset for the inputs design D3 maps; inputs the theme cannot express
// (surface.overlay/subtle, primary.muted, the status bases warning/success/
// info) fall back to the kit per-variant defaults; everything the derivation
// can compute (hover/active/selection/borderHover/focusRing/…) is left unset
// so it is derived from the theme's own colors.
function derivationInput(variant, colors, preset, selection) {
  const kc = preset.colors;
  const surface = {
    background: colors.background ?? kc.surface.background,
    foreground: colors.foreground ?? kc.surface.foreground,
    muted: colors.muted ?? kc.surface.muted,
    mutedForeground: colors.mutedForeground ?? kc.surface.mutedForeground,
    elevated: colors.card ?? kc.surface.elevated,
  };
  if (colors.secondary !== undefined) surface.subtle = colors.secondary;
  else if (kc.surface.subtle !== undefined) surface.subtle = kc.surface.subtle;
  if (kc.surface.overlay !== undefined) surface.overlay = kc.surface.overlay;
  const primary = { base: colors.primary ?? kc.primary.base };
  if (colors.primaryForeground !== undefined)
    primary.foreground = colors.primaryForeground;
  if (kc.primary.muted !== undefined) primary.muted = kc.primary.muted;
  const interactive = { border: colors.border ?? kc.interactive.border };
  if (selection !== undefined) interactive.selection = selection;
  return {
    metadata: { variant },
    colors: {
      primary,
      surface,
      interactive,
      status: {
        error: colors.destructive ?? kc.status.error,
        warning: kc.status.warning,
        success: kc.status.success,
        info: kc.status.info,
      },
    },
  };
}

// The legacy client dims dark-variant terminal backgrounds by 0.8 per channel
// at render time; the catalog bakes that in so the browser does no color math.
function dimBackground(value, themeId) {
  if (!/^#[\da-f]{6}$/i.test(value)) {
    throw new Error(
      `theme "${themeId}": dark terminal background "${value}" is not a #rrggbb color; ` +
        "cannot bake the legacy 0.8 background dim",
    );
  }
  const channels = [1, 3, 5].map((i) =>
    Math.round(parseInt(value.slice(i, i + 2), 16) * 0.8)
      .toString(16)
      .padStart(2, "0"),
  );
  return `#${channels.join("")}`;
}

function buildVariantRecord(theme, variantName, kit) {
  const variant = theme.variants[variantName];
  const colors = variant.colors ?? {};
  const terminal = variant.terminal ?? {};
  const input = derivationInput(
    variantName,
    colors,
    kit.presets[variantName],
    terminal.selection,
  );
  const resolved = resolveTheme(input);
  const inheritsDefaults = theme.id === DEFAULT_THEME_ID;
  const tokens = inheritsDefaults
    ? null
    : Object.fromEntries(
        tokenEntries(resolved).map(([name, value]) => [name.slice(2), value]),
      );
  const rawBackground = terminal.background ?? colors.background;
  const foreground = terminal.foreground ?? colors.foreground;
  if (typeof rawBackground !== "string" || rawBackground === "") {
    throw new Error(
      `theme "${theme.id}": ${variantName} variant has no terminal background ` +
        "(colors.background and terminal.background are both unset)",
    );
  }
  if (typeof foreground !== "string" || foreground === "") {
    throw new Error(
      `theme "${theme.id}": ${variantName} variant has no terminal foreground ` +
        "(colors.foreground and terminal.foreground are both unset)",
    );
  }
  const ansi = terminal.ansi;
  if (
    !Array.isArray(ansi) ||
    ansi.length !== 16 ||
    !ansi.every((c) => typeof c === "string")
  ) {
    throw new Error(
      `theme "${theme.id}": ${variantName} terminal palette must declare exactly 16 ANSI entries`,
    );
  }
  return {
    editorTheme: theme.editorTheme?.[variantName] ?? null,
    inheritsDefaults,
    terminal: {
      ansi: [...ansi],
      background:
        variantName === "dark"
          ? dimBackground(rawBackground, theme.id)
          : rawBackground,
      cursor: terminal.cursor ?? foreground,
      // cursorAccent defaults to the pre-dim background, matching the legacy
      // palette semantics.
      cursorAccent: terminal.cursorAccent ?? rawBackground,
      foreground,
      selection: terminal.selection ?? resolved.colors.interactive.selection,
    },
    tokens,
  };
}

export function buildThemeRecord(theme, kit) {
  return {
    description: theme.description ?? null,
    id: theme.id,
    name: theme.name,
    variants: {
      light: theme.variants?.light
        ? buildVariantRecord(theme, "light", kit)
        : null,
      dark: theme.variants?.dark
        ? buildVariantRecord(theme, "dark", kit)
        : null,
    },
  };
}

// ---------------------------------------------------------------------------
// Icon themes: convert the VS Code manifests (design D5).
// ---------------------------------------------------------------------------

const capitalize = (value) => value.charAt(0).toUpperCase() + value.slice(1);

const unsafeId = (value) =>
  value.includes("/") || value.includes("\\") || value.includes("..");

// Convert one manifest into a catalog icon-theme record. `helpers.exists(rel)`
// reports whether a manifest-relative path (e.g. "icons/apache.svg") exists in
// the theme directory; `helpers.list()` returns every file in that directory
// (manifest-relative, posix separators) for orphan-artwork accounting.
// `options.languageExtensions` overrides the LANGUAGE_EXTENSIONS fold table
// (tests only).
export function convertIconTheme(id, manifest, helpers, options = {}) {
  const languageExtensions = options.languageExtensions ?? LANGUAGE_EXTENSIONS;
  const problems = [];
  const defs = manifest.iconDefinitions ?? {};
  if (unsafeId(id)) {
    problems.push(`icon theme id "${id}" must not contain '/', '\\' or '..'`);
  }
  for (const glyphId of Object.keys(defs)) {
    if (unsafeId(glyphId)) {
      problems.push(
        `icon theme "${id}": glyph id "${glyphId}" must not contain '/', '\\' or '..'`,
      );
    }
  }
  const defaults = {
    file: manifest.file ?? null,
    folder: manifest.folder ?? null,
    folderExpanded: manifest.folderExpanded ?? null,
    rootFolder: manifest.rootFolder ?? null,
    rootFolderExpanded: manifest.rootFolderExpanded ?? null,
  };
  const rules = {};
  for (const section of RULE_SECTIONS) {
    const out = {};
    for (const [key, glyph] of Object.entries(manifest[section] ?? {})) {
      const normalized =
        section === "fileExtensions"
          ? key.toLowerCase().replace(/^\.+/, "")
          : key.toLowerCase();
      if (normalized in out && out[normalized] !== glyph) {
        problems.push(
          `icon theme "${id}": ${section} rules "${key}" collapse to "${normalized}" ` +
            `with conflicting glyphs ("${out[normalized]}" vs "${glyph}")`,
        );
        continue;
      }
      out[normalized] = glyph;
    }
    rules[section] = out;
  }
  // Fold languageIds into fileExtensions (design D5 "Folded keys"): an
  // explicit fileExtensions rule always wins; two language ids folding the
  // same extension to different glyphs fail; an id missing from the table
  // fails; an id with an empty table entry is an intentional no-fold.
  const fold = { folded: 0, skipped: 0, noFold: 0 };
  const foldedFrom = new Map(); // extension -> { glyph, langId }
  for (const [langId, glyph] of Object.entries(manifest.languageIds ?? {})) {
    const extensions = languageExtensions[langId];
    if (extensions === undefined) {
      problems.push(
        `icon theme "${id}": language id "${langId}" is missing from the ` +
          "generator's LANGUAGE_EXTENSIONS table",
      );
      continue;
    }
    if (extensions.length === 0) {
      fold.noFold++;
      continue;
    }
    for (const extension of extensions) {
      const prior = foldedFrom.get(extension);
      if (prior !== undefined) {
        if (prior.glyph !== glyph) {
          problems.push(
            `icon theme "${id}": language ids "${prior.langId}" and "${langId}" ` +
              `both fold extension "${extension}" to different glyphs ` +
              `("${prior.glyph}" vs "${glyph}")`,
          );
        }
        continue;
      }
      if (extension in rules.fileExtensions) {
        fold.skipped++; // explicit rule wins
        continue;
      }
      rules.fileExtensions[extension] = glyph;
      foldedFrom.set(extension, { glyph, langId });
      fold.folded++;
    }
  }
  const referenced = new Set();
  for (const section of RULE_SECTIONS) {
    for (const [key, glyph] of Object.entries(rules[section])) {
      referenced.add(glyph);
      if (!(glyph in defs)) {
        problems.push(
          `icon theme "${id}": ${section} rule "${key}" targets undefined glyph "${glyph}"`,
        );
      }
    }
  }
  for (const [slot, glyph] of Object.entries(defaults)) {
    if (glyph === null) continue;
    referenced.add(glyph);
    if (!(glyph in defs)) {
      problems.push(
        `icon theme "${id}": default "${slot}" targets undefined glyph "${glyph}"`,
      );
    }
  }
  const glyphs = {};
  const assets = new Map(); // catalog asset file name -> manifest-relative source path
  for (const glyph of [...referenced].sort()) {
    const def = defs[glyph];
    if (!def) continue; // dangling reference already reported
    if (typeof def.iconPath !== "string" || def.iconPath === "") {
      problems.push(`icon theme "${id}": glyph "${glyph}" has no iconPath`);
      continue;
    }
    const source = def.iconPath.replace(/^\.\//, "");
    if (!helpers.exists(source)) {
      problems.push(
        `icon theme "${id}": glyph "${glyph}" asset "${source}" does not exist`,
      );
      continue;
    }
    const asset = `${glyph}${extname(source)}`;
    glyphs[glyph] = { asset };
    assets.set(asset, source);
  }
  if (problems.length > 0) {
    throw new Error(
      `invalid icon theme:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
  }
  const pruned = Object.keys(defs)
    .filter((defId) => !referenced.has(defId))
    .sort();
  const usedSources = new Set(assets.values());
  const orphans = helpers
    .list()
    .filter((file) => file.startsWith("icons/") && !usedSources.has(file))
    .sort();
  const dropped = {};
  for (const key of DROPPED_MANIFEST_KEYS) {
    if (key in manifest) {
      const value = manifest[key];
      dropped[key] =
        value !== null && typeof value === "object"
          ? Object.keys(value).length
          : 1;
    }
  }
  const record = {
    defaults,
    fileExtensions: rules.fileExtensions,
    fileNames: rules.fileNames,
    folderNames: rules.folderNames,
    folderNamesExpanded: rules.folderNamesExpanded,
    glyphs,
    id,
    name: ICON_THEME_NAMES[id] ?? capitalize(id),
  };
  return {
    record,
    assets,
    stats: { glyphCount: referenced.size, pruned, orphans, dropped, fold },
  };
}

// ---------------------------------------------------------------------------
// Validation (catalog integrity rules; generation fails on any problem).
// ---------------------------------------------------------------------------

export function validateCatalog({ themes, iconThemes, tokenKeys }) {
  const problems = [];
  const themeIds = new Set();
  for (const theme of themes) {
    const label =
      typeof theme?.id === "string" && theme.id !== "" ? theme.id : "<unknown>";
    if (typeof theme?.id !== "string" || theme.id === "") {
      problems.push("a theme has a missing or empty id");
    } else {
      if (themeIds.has(theme.id))
        problems.push(`duplicate theme id "${theme.id}"`);
      themeIds.add(theme.id);
      if (unsafeId(theme.id)) {
        problems.push(
          `theme "${label}": id must not contain '/', '\\' or '..'`,
        );
      }
    }
    if (typeof theme?.name !== "string" || theme.name.trim() === "") {
      problems.push(`theme "${label}": name must be a non-empty string`);
    }
    const variants = theme?.variants ?? {};
    // Dark-only themes must record the missing light variant explicitly.
    if (!("light" in variants) || !("dark" in variants)) {
      problems.push(
        `theme "${label}": variants must record both "light" and "dark" keys`,
      );
    }
    if (variants.light == null && variants.dark == null) {
      problems.push(`theme "${label}": declares no appearance variant`);
    }
    for (const variantName of ["light", "dark"]) {
      const variant = variants[variantName];
      if (variant == null) continue;
      const ansi = variant.terminal?.ansi;
      if (
        !Array.isArray(ansi) ||
        ansi.length !== 16 ||
        !ansi.every((c) => typeof c === "string")
      ) {
        const count = Array.isArray(ansi) ? ansi.length : "no";
        problems.push(
          `theme "${label}": ${variantName} terminal palette has ${count} ANSI entries, expected 16`,
        );
      }
      if (variant.inheritsDefaults === true) {
        if (variant.tokens !== null) {
          problems.push(
            `theme "${label}": ${variantName} inherits defaults but carries tokens`,
          );
        }
      } else {
        const keys = Object.keys(variant.tokens ?? {}).sort();
        const missing = tokenKeys.filter((key) => !keys.includes(key));
        const unexpected = keys.filter((key) => !tokenKeys.includes(key));
        if (missing.length > 0 || unexpected.length > 0) {
          const detail = [
            missing.length > 0 ? `missing [${missing.join(", ")}]` : null,
            unexpected.length > 0
              ? `unexpected [${unexpected.join(", ")}]`
              : null,
          ]
            .filter(Boolean)
            .join("; ");
          problems.push(
            `theme "${label}": ${variantName} token set does not match the kit's themeable tokens (${detail})`,
          );
        }
      }
    }
  }
  const iconThemeIds = new Set();
  for (const iconTheme of iconThemes) {
    const label =
      typeof iconTheme?.id === "string" && iconTheme.id !== ""
        ? iconTheme.id
        : "<unknown>";
    if (typeof iconTheme?.id !== "string" || iconTheme.id === "") {
      problems.push("an icon theme has a missing or empty id");
    } else {
      if (iconThemeIds.has(iconTheme.id))
        problems.push(`duplicate icon theme id "${iconTheme.id}"`);
      iconThemeIds.add(iconTheme.id);
      if (unsafeId(iconTheme.id)) {
        problems.push(
          `icon theme "${label}": id must not contain '/', '\\' or '..'`,
        );
      }
    }
    if (typeof iconTheme?.name !== "string" || iconTheme.name.trim() === "") {
      problems.push(`icon theme "${label}": name must be a non-empty string`);
    }
    const glyphs = iconTheme?.glyphs ?? {};
    for (const glyphId of Object.keys(glyphs)) {
      if (unsafeId(glyphId)) {
        problems.push(
          `icon theme "${label}": glyph id "${glyphId}" must not contain '/', '\\' or '..'`,
        );
      }
    }
    const checkTarget = (where, glyph) => {
      if (glyph !== null && typeof glyph === "string" && !(glyph in glyphs)) {
        problems.push(
          `icon theme "${label}": ${where} targets undefined glyph "${glyph}"`,
        );
      }
    };
    for (const section of RULE_SECTIONS) {
      for (const [key, glyph] of Object.entries(iconTheme?.[section] ?? {})) {
        checkTarget(`${section} rule "${key}"`, glyph);
      }
    }
    for (const [slot, glyph] of Object.entries(iconTheme?.defaults ?? {})) {
      checkTarget(`default "${slot}"`, glyph);
    }
  }
  if (problems.length > 0) {
    throw new Error(
      `invalid theme catalog:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Canonical JSON: sorted keys, two-space indent, trailing newline, and the
// same inline/expand layout the repo's Biome formatter produces for JSON.
// ---------------------------------------------------------------------------

const LINE_WIDTH = 80;

function inlineJson(value) {
  if (value === null) return "null";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number" || typeof value === "boolean")
    return String(value);
  if (Array.isArray(value)) {
    if (value.length === 0) return "[]";
    return `[${value.map(inlineJson).join(", ")}]`;
  }
  const keys = Object.keys(value).sort();
  if (keys.length === 0) return "{}";
  return `{ ${keys.map((key) => `${JSON.stringify(key)}: ${inlineJson(value[key])}`).join(", ")} }`;
}

function renderJson(value, indent, column) {
  const inline = inlineJson(value);
  if (column + inline.length <= LINE_WIDTH) return inline;
  const pad = " ".repeat(indent);
  const childPad = " ".repeat(indent + 2);
  if (Array.isArray(value)) {
    const items = value.map(
      (item) => `${childPad}${renderJson(item, indent + 2, indent + 2)}`,
    );
    return `[\n${items.join(",\n")}\n${pad}]`;
  }
  const items = Object.keys(value)
    .sort()
    .map((key) => {
      const header = `${childPad}${JSON.stringify(key)}: `;
      return `${header}${renderJson(value[key], indent + 2, indent + 2 + header.length - childPad.length)}`;
    });
  return `{\n${items.join(",\n")}\n${pad}}`;
}

export function serializeCatalog(value) {
  return `${renderJson(value, 0, 0)}\n`;
}

// ---------------------------------------------------------------------------
// Generation, disk diffing, and writing.
// ---------------------------------------------------------------------------

function walkFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length > 0) {
    const current = stack.pop();
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) stack.push(path);
      else out.push(path);
    }
  }
  return out.sort();
}

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

// Build the full catalog in memory. Returns
// { files: Map<catalog-relative path, string | Buffer>, themes, iconThemes, stats }.
export async function generate({ rootDir = REPO_ROOT } = {}) {
  const kit = loadKitDefaults(rootDir);
  const builtin = await loadBuiltinThemes(rootDir);
  const themes = builtin
    .map((theme) => buildThemeRecord(theme, kit))
    .sort(byId);

  const files = new Map();
  const iconThemes = [];
  const stats = [];
  const iconRoot = join(rootDir, ICON_THEMES_DIR);
  const iconThemeIds = readdirSync(iconRoot, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isDirectory() &&
        existsSync(join(iconRoot, entry.name, "icons.json")),
    )
    .map((entry) => entry.name)
    .sort();
  for (const id of iconThemeIds) {
    const dir = join(iconRoot, id);
    const manifest = JSON.parse(readFileSync(join(dir, "icons.json"), "utf8"));
    const {
      record,
      assets,
      stats: iconStats,
    } = convertIconTheme(id, manifest, {
      exists: (rel) => existsSync(join(dir, rel)),
      list: () =>
        walkFiles(dir).map((path) => relative(dir, path).split(sep).join("/")),
    });
    iconThemes.push(record);
    for (const [asset, source] of assets) {
      files.set(`icons/${id}/${asset}`, readFileSync(join(dir, source)));
    }
    stats.push({ id, ...iconStats });
  }
  iconThemes.sort(byId);

  validateCatalog({ themes, iconThemes, tokenKeys: kit.tokenKeys });

  files.set(
    "themes.json",
    serializeCatalog({
      defaultThemeId: DEFAULT_THEME_ID,
      themes,
      version: CATALOG_VERSION,
    }),
  );
  files.set(
    "icon-themes.json",
    serializeCatalog({
      defaultIconThemeId: DEFAULT_ICON_THEME_ID,
      iconThemes,
      version: CATALOG_VERSION,
    }),
  );
  const ordered = new Map(
    [...files].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );
  return { files: ordered, themes, iconThemes, stats };
}

// Filesystem access for the committed catalog on disk (used by --check and by
// the drift tests).
export function diskCatalogAccess(rootDir) {
  const catalogDir = join(rootDir, CATALOG_DIR);
  return {
    readFile: (rel) => {
      try {
        return readFileSync(join(catalogDir, rel));
      } catch {
        return null;
      }
    },
    listFiles: () =>
      existsSync(catalogDir)
        ? walkFiles(catalogDir).map((path) =>
            relative(catalogDir, path).split(sep).join("/"),
          )
        : [],
  };
}

// Compare a generated catalog against what is committed. Returns the sorted
// catalog-relative paths that differ, are missing, or are stale extras.
export function diffCatalog(files, { readFile, listFiles }) {
  const stale = new Set();
  for (const [rel, content] of files) {
    const expected =
      typeof content === "string" ? Buffer.from(content, "utf8") : content;
    const disk = readFile(rel);
    if (disk === null || !Buffer.from(disk).equals(expected)) stale.add(rel);
  }
  for (const rel of listFiles()) {
    if (!files.has(rel)) stale.add(rel);
  }
  return [...stale].sort();
}

// Write the catalog to disk: remove stale files, write new/changed ones,
// prune emptied directories.
export function writeCatalog(rootDir, files) {
  const catalogDir = join(rootDir, CATALOG_DIR);
  mkdirSync(catalogDir, { recursive: true });
  const access = diskCatalogAccess(rootDir);
  for (const rel of access.listFiles()) {
    if (!files.has(rel)) rmSync(join(catalogDir, rel));
  }
  for (const [rel, content] of files) {
    const dest = join(catalogDir, rel);
    const bytes =
      typeof content === "string" ? Buffer.from(content, "utf8") : content;
    if (existsSync(dest) && readFileSync(dest).equals(bytes)) continue;
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
  }
  // Prune empty directories left behind by removed assets.
  const iconsDir = join(catalogDir, "icons");
  if (existsSync(iconsDir)) {
    for (const entry of readdirSync(iconsDir, { withFileTypes: true })) {
      if (
        entry.isDirectory() &&
        readdirSync(join(iconsDir, entry.name)).length === 0
      ) {
        rmSync(join(iconsDir, entry.name), { recursive: true });
      }
    }
    if (readdirSync(iconsDir).length === 0)
      rmSync(iconsDir, { recursive: true });
  }
}

function formatStats({ themes, stats }) {
  const lines = [];
  const defaultTheme = themes.find((theme) => theme.id === DEFAULT_THEME_ID);
  lines.push(
    `${themes.length} themes (default: ${DEFAULT_THEME_ID}${defaultTheme ? "" : " — MISSING!"})`,
  );
  for (const stat of stats) {
    const dropped = Object.entries(stat.dropped)
      .map(([key, count]) => `${key} (${count})`)
      .join(", ");
    lines.push(
      `icon theme "${stat.id}": ${stat.glyphCount} glyphs, ` +
        `folded ${stat.fold.folded} language rules ` +
        `(${stat.fold.skipped} skipped: explicit rule wins, ${stat.fold.noFold} no-fold), ` +
        `dropped keys: ${dropped === "" ? "none" : dropped}; ` +
        `pruned ${stat.pruned.length} unused definitions, ` +
        `${stat.orphans.length} artwork files not shipped`,
    );
    if (stat.pruned.length > 0) {
      lines.push(`  unused definitions: ${stat.pruned.join(", ")}`);
    }
  }
  return lines;
}

const isMain =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const check = process.argv.slice(2).includes("--check");
  try {
    const generated = await generate({ rootDir: REPO_ROOT });
    for (const line of formatStats(generated)) console.log(line);
    if (check) {
      const stale = diffCatalog(generated.files, diskCatalogAccess(REPO_ROOT));
      if (stale.length > 0) {
        console.error(
          "build-in/catalog is stale; regenerate with `npm run catalog:generate`. " +
            `Stale artifact${stale.length === 1 ? "" : "s"}: ${stale
              .map((rel) => join(CATALOG_DIR, rel))
              .join(", ")}`,
        );
        process.exit(1);
      }
      console.log("build-in/catalog is up to date");
    } else {
      writeCatalog(REPO_ROOT, generated.files);
      console.log(`wrote ${join(CATALOG_DIR)} (${generated.files.size} files)`);
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
