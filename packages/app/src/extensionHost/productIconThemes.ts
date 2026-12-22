import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";

import type {
  ProductIconFontFace,
  ProductIconGlyph,
  ProductIconThemeRecord,
} from "../utils/themeApi";
import {
  extensionAddress,
  extensionResourceUrl,
  resolveExtensionPath,
} from "./extensionAddress";

/**
 * One `contributes.productIconThemes` entry of an installed extension, with the
 * resource URL its manifest and font files are served from.
 */
export interface ContributedProductIconTheme {
  readonly extensionId: string;
  readonly id: string;
  readonly label: string;
  readonly address: string;
  /** The theme manifest path beneath the extension root, as path segments. */
  readonly themePath: readonly string[];
  readonly themeUrl: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

const UNSAFE_KEYS = new Set(["__proto__", "prototype", "constructor"]);

function safeKey(key: string): string | null {
  return key === "" || UNSAFE_KEYS.has(key) ? null : key;
}

/** The product-icon-theme contributions of the scan's installed extensions. */
export function contributedProductIconThemes(
  extensions: readonly unknown[],
  roots: ExtensionRoots = {},
): ContributedProductIconTheme[] {
  const contributions: ContributedProductIconTheme[] = [];
  for (const description of extensions) {
    if (!isRecord(description)) continue;
    const contributes = isRecord(description.contributes)
      ? description.contributes
      : null;
    const declared = contributes?.productIconThemes;
    if (!Array.isArray(declared)) continue;
    const address = extensionAddress(description, roots);
    if (address === "") continue;
    const identifier = isRecord(description.identifier)
      ? description.identifier
      : null;
    const extensionId =
      text(identifier?.value) || text(description.id) || address;
    for (const entry of declared) {
      if (!isRecord(entry)) continue;
      const id = text(entry.id).trim();
      const label = text(entry.label).trim() || id;
      const themePath = resolveExtensionPath(text(entry.path));
      if (id === "" || themePath === null) continue;
      contributions.push({
        extensionId,
        id,
        label,
        address,
        themePath,
        themeUrl: extensionResourceUrl(address, themePath),
      });
    }
  }
  return contributions;
}

const FORMAT_ALIASES: Readonly<Record<string, string>> = {
  woff: "woff",
  woff2: "woff2",
  truetype: "truetype",
  ttf: "truetype",
  opentype: "opentype",
  otf: "opentype",
};

const FORMAT_BY_EXTENSION: Readonly<Record<string, string>> = {
  woff: "woff",
  woff2: "woff2",
  ttf: "truetype",
  otf: "opentype",
};

function normalizeFontFormat(
  rawFormat: string,
  rawPath: string,
): string | null {
  const declared = rawFormat.trim().toLowerCase();
  if (declared !== "" && Object.hasOwn(FORMAT_ALIASES, declared)) {
    return FORMAT_ALIASES[declared] ?? null;
  }
  const extension = rawPath.toLowerCase().split(".").pop() ?? "";
  return Object.hasOwn(FORMAT_BY_EXTENSION, extension)
    ? (FORMAT_BY_EXTENSION[extension] ?? null)
    : null;
}

const VALID_WEIGHT = /^(?:normal|bold|lighter|bolder|[1-9]00)$/;
const VALID_STYLE = /^(?:normal|italic|oblique)$/;

function fontWeight(value: unknown): string {
  const weight = text(value).trim().toLowerCase();
  return VALID_WEIGHT.test(weight) ? weight : "normal";
}

function fontStyle(value: unknown): string {
  const style = text(value).trim().toLowerCase();
  return VALID_STYLE.test(style) ? style : "normal";
}

function hashText(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function fontSources(
  raw: unknown,
  contribution: ContributedProductIconTheme,
  themeDirectory: readonly string[],
): Array<{ url: string; format: string }> {
  if (!Array.isArray(raw)) return [];
  const sources: Array<{ url: string; format: string }> = [];
  for (const entry of raw) {
    const path =
      typeof entry === "string"
        ? entry
        : isRecord(entry)
          ? text(entry.path)
          : "";
    if (path.trim() === "") continue;
    const format = normalizeFontFormat(
      isRecord(entry) ? text(entry.format) : "",
      path,
    );
    if (format === null) continue;
    const assetPath = resolveExtensionPath(path, themeDirectory);
    if (assetPath === null) continue;
    sources.push({
      url: extensionResourceUrl(contribution.address, assetPath),
      format,
    });
  }
  return sources;
}

interface ParsedFont {
  readonly id: string;
  readonly face: ProductIconFontFace;
}

/**
 * Parses a VS Code product-icon font character: a backslash hex escape
 * (`\e000`, `\uE000`, `\u{e000}`, `\U000E000`), a `U+E000` escape, or one
 * literal Unicode character. Control characters and lone surrogates are
 * refused.
 */
export function parseFontCharacter(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const raw = value.trim();
  if (raw === "") return null;
  let codePoint: number;
  const escaped =
    /^\\(?:u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([0-9a-fA-F]{1,6}))$/.exec(
      raw,
    );
  if (escaped) {
    const group = escaped[1] ?? escaped[2] ?? escaped[3] ?? escaped[4];
    codePoint = Number.parseInt(group ?? "", 16);
  } else {
    const plus = /^u\+([0-9a-fA-F]{4,6})$/i.exec(raw);
    if (plus) {
      codePoint = Number.parseInt(plus[1] ?? "", 16);
    } else {
      if (raw.startsWith("\\")) return null;
      const characters = [...raw];
      if (characters.length !== 1) return null;
      codePoint = characters[0]?.codePointAt(0) ?? -1;
    }
  }
  if (
    !Number.isInteger(codePoint) ||
    codePoint <= 0x1f ||
    codePoint > 0x10ffff ||
    (codePoint >= 0xd800 && codePoint <= 0xdfff)
  ) {
    return null;
  }
  return String.fromCodePoint(codePoint);
}

function parseFonts(
  manifest: Record<string, unknown>,
  contribution: ContributedProductIconTheme,
  themeDirectory: readonly string[],
): ParsedFont[] {
  const declared = manifest.fonts;
  if (!Array.isArray(declared)) return [];
  const fonts: ParsedFont[] = [];
  const seen = new Set<string>();
  const idHash = hashText(contribution.id);
  for (const entry of declared) {
    if (!isRecord(entry)) continue;
    const id = safeKey(text(entry.id).trim());
    if (id === null || seen.has(id)) continue;
    const sources = fontSources(entry.src, contribution, themeDirectory);
    if (sources.length === 0) continue;
    seen.add(id);
    fonts.push({
      id,
      face: {
        family: `ttyx-product-icon-${idHash}-${fonts.length}`,
        sources,
        weight: fontWeight(entry.weight),
        style: fontStyle(entry.style),
      },
    });
  }
  return fonts;
}

/**
 * Converts one VS Code product-icon-theme manifest into the app's record.
 * Relative font paths resolve beneath the manifest's own directory and are
 * addressed through the extension resource route. Malformed font sources and
 * glyph definitions are dropped rather than failing the whole theme.
 */
export function convertContributedProductIconTheme(
  contribution: ContributedProductIconTheme,
  manifest: unknown,
): ProductIconThemeRecord {
  if (!isRecord(manifest)) {
    throw new Error(`product icon theme "${contribution.id}" is not an object`);
  }
  const themeDirectory = contribution.themePath.slice(0, -1);
  const parsedFonts = parseFonts(manifest, contribution, themeDirectory);
  if (parsedFonts.length === 0) {
    throw new Error(
      `product icon theme "${contribution.id}" defines no usable fonts`,
    );
  }
  const defaultFont = parsedFonts[0]!;
  const fontsById = new Map(
    parsedFonts.map((parsed) => [parsed.id, parsed] as const),
  );
  const definitions = isRecord(manifest.iconDefinitions)
    ? manifest.iconDefinitions
    : {};
  const glyphs: Record<string, ProductIconGlyph> = {};
  for (const [rawId, definition] of Object.entries(definitions)) {
    const glyphId = safeKey(rawId);
    if (
      glyphId === null ||
      !isRecord(definition) ||
      Object.hasOwn(glyphs, glyphId)
    ) {
      continue;
    }
    const character = parseFontCharacter(definition.fontCharacter);
    if (character === null) continue;
    const fontId = text(definition.fontId).trim();
    const font = fontId === "" ? defaultFont : (fontsById.get(fontId) ?? null);
    if (font === null) continue;
    glyphs[glyphId] = {
      character,
      fontFamily: font.face.family,
      fontWeight: font.face.weight,
      fontStyle: font.face.style,
    };
  }
  if (Object.keys(glyphs).length === 0) {
    throw new Error(
      `product icon theme "${contribution.id}" defines no usable glyphs`,
    );
  }
  return {
    id: contribution.id,
    name: contribution.label,
    fonts: parsedFonts.map((parsed) => parsed.face),
    glyphs,
  };
}

function cssString(value: string): string {
  return `"${value
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r/g, "\\d ")
    .replace(/\n/g, "\\a ")}"`;
}

/** The `@font-face` rules for every loaded extension product icon theme. */
export function productIconThemeCss(
  themes: readonly ProductIconThemeRecord[],
): string {
  const rules: string[] = [];
  for (const theme of themes) {
    for (const font of theme.fonts) {
      if (font.sources.length === 0) continue;
      const sources = font.sources
        .map(
          (source) =>
            `url(${cssString(source.url)}) format(${cssString(source.format)})`,
        )
        .join(", ");
      rules.push(
        `@font-face{font-family:${cssString(font.family)};src:${sources};font-weight:${font.weight};font-style:${font.style};font-display:block;}`,
      );
    }
  }
  return rules.join("\n");
}

export interface LoadProductIconThemesOptions {
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

/**
 * Fetches and converts every product icon theme the scan's extensions
 * contribute. A contribution whose manifest fails to load or parse is skipped
 * and logged; the remaining themes still load.
 */
export async function loadExtensionProductIconThemes(
  scan: ExtensionScan,
  roots: ExtensionRoots = {},
  options: LoadProductIconThemesOptions = {},
): Promise<ProductIconThemeRecord[]> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const log =
    options.log ??
    ((message: string) => console.debug(`[productIconTheme] ${message}`));
  const contributions = contributedProductIconThemes(scan.extensions, roots);
  if (contributions.length === 0) return [];

  const loaded = await Promise.all(
    contributions.map(async (contribution) => {
      try {
        const response = await fetchImpl(contribution.themeUrl, {
          signal: options.signal,
        });
        if (!response.ok) {
          log(
            `${contribution.extensionId} product icon theme "${contribution.id}" answered ${response.status}`,
          );
          return null;
        }
        return convertContributedProductIconTheme(
          contribution,
          await response.json(),
        );
      } catch (error) {
        if (options.signal?.aborted) return null;
        const reason = error instanceof Error ? error.message : String(error);
        log(
          `${contribution.extensionId} product icon theme "${contribution.id}" could not load: ${reason}`,
        );
        return null;
      }
    }),
  );

  const themes: ProductIconThemeRecord[] = [];
  const seen = new Set<string>();
  for (const theme of loaded) {
    if (theme === null || seen.has(theme.id)) continue;
    seen.add(theme.id);
    themes.push(theme);
  }
  return themes;
}
