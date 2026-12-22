import { type ExtensionRoots, LANGUAGE_EXTENSIONS } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";

import type { IconThemeRecord } from "../utils/themeApi";
import {
  extensionAddress,
  extensionResourceUrl,
  resolveExtensionPath,
} from "./extensionAddress";

/**
 * One `contributes.iconThemes` entry of an installed extension, with the
 * resource URL its manifest and glyph assets are served from.
 */
export interface ContributedIconTheme {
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

/** The icon-theme contributions of the scan's installed extensions. */
export function contributedIconThemes(
  extensions: readonly unknown[],
  roots: ExtensionRoots = {},
): ContributedIconTheme[] {
  const contributions: ContributedIconTheme[] = [];
  for (const description of extensions) {
    if (!isRecord(description)) continue;
    const contributes = isRecord(description.contributes)
      ? description.contributes
      : null;
    const declared = contributes?.iconThemes;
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

function stringMap(
  value: unknown,
  normalizeKey: (key: string) => string,
  hasGlyph: (glyph: string) => boolean,
): Record<string, string> {
  if (!isRecord(value)) return {};
  const result: Record<string, string> = {};
  for (const [rawKey, glyph] of Object.entries(value)) {
    if (typeof glyph !== "string" || !hasGlyph(glyph)) continue;
    const key = safeKey(normalizeKey(rawKey));
    if (key === null || Object.hasOwn(result, key)) continue;
    result[key] = glyph;
  }
  return result;
}

/**
 * Converts one VS Code icon-theme manifest into the app's icon-theme record.
 * Relative glyph paths resolve beneath the manifest's own directory and are
 * addressed through the extension resource route. Unknown language ids are
 * ignored and malformed references are dropped rather than failing the whole
 * theme, so one imperfect contribution cannot take down the picker.
 */
export function convertContributedIconTheme(
  contribution: ContributedIconTheme,
  manifest: unknown,
): IconThemeRecord {
  if (!isRecord(manifest)) {
    throw new Error(`icon theme "${contribution.id}" is not an object`);
  }
  const themeDirectory = contribution.themePath.slice(0, -1);
  const definitions = isRecord(manifest.iconDefinitions)
    ? manifest.iconDefinitions
    : {};
  const glyphEntries: Array<[string, { asset: string; url: string }]> = [];
  for (const [rawId, definition] of Object.entries(definitions)) {
    const glyphId = safeKey(rawId);
    if (glyphId === null || !isRecord(definition)) continue;
    const iconPath = text(definition.iconPath);
    const assetPath = resolveExtensionPath(iconPath, themeDirectory);
    if (assetPath === null) continue;
    glyphEntries.push([
      glyphId,
      {
        asset: assetPath[assetPath.length - 1] ?? "",
        url: extensionResourceUrl(contribution.address, assetPath),
      },
    ]);
  }
  if (glyphEntries.length === 0) {
    throw new Error(`icon theme "${contribution.id}" defines no usable glyphs`);
  }
  const glyphs = Object.fromEntries(glyphEntries) as IconThemeRecord["glyphs"];
  const hasGlyph = (glyph: string): boolean => Object.hasOwn(glyphs, glyph);

  const defaultGlyph = (key: string): string | null => {
    const glyph = manifest[key];
    return typeof glyph === "string" && hasGlyph(glyph) ? glyph : null;
  };

  const fileNames = stringMap(
    manifest.fileNames,
    (key) => key.toLowerCase(),
    hasGlyph,
  );
  const fileExtensions = stringMap(
    manifest.fileExtensions,
    (key) => key.toLowerCase().replace(/^\.+/, ""),
    hasGlyph,
  );
  const folderNames = stringMap(
    manifest.folderNames,
    (key) => key.toLowerCase(),
    hasGlyph,
  );
  const folderNamesExpanded = stringMap(
    manifest.folderNamesExpanded,
    (key) => key.toLowerCase(),
    hasGlyph,
  );

  if (isRecord(manifest.languageIds)) {
    const folded = new Map<string, string>();
    for (const [languageId, glyph] of Object.entries(manifest.languageIds)) {
      if (typeof glyph !== "string" || !hasGlyph(glyph)) continue;
      const extensions = Object.hasOwn(LANGUAGE_EXTENSIONS, languageId)
        ? LANGUAGE_EXTENSIONS[languageId]
        : undefined;
      if (!extensions) continue;
      for (const rawExtension of extensions) {
        const extension = rawExtension.toLowerCase().replace(/^\.+/, "");
        if (extension === "") continue;
        if (Object.hasOwn(fileExtensions, extension)) continue;
        const prior = folded.get(extension);
        if (prior !== undefined) continue;
        fileExtensions[extension] = glyph;
        folded.set(extension, glyph);
      }
    }
  }

  return {
    id: contribution.id,
    name: contribution.label,
    glyphs,
    defaults: {
      file: defaultGlyph("file"),
      folder: defaultGlyph("folder"),
      folderExpanded: defaultGlyph("folderExpanded"),
      rootFolder: defaultGlyph("rootFolder"),
      rootFolderExpanded: defaultGlyph("rootFolderExpanded"),
    },
    fileNames,
    fileExtensions,
    folderNames,
    folderNamesExpanded,
  };
}

export interface LoadExtensionIconThemesOptions {
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
  readonly log?: (message: string) => void;
}

/**
 * Fetches and converts every icon theme the scan's extensions contribute.
 * A contribution whose manifest fails to load or parse is skipped and logged;
 * the remaining themes still load.
 */
export async function loadExtensionIconThemes(
  scan: ExtensionScan,
  roots: ExtensionRoots = {},
  options: LoadExtensionIconThemesOptions = {},
): Promise<IconThemeRecord[]> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const log =
    options.log ??
    ((message: string) => console.debug(`[iconTheme] ${message}`));
  const contributions = contributedIconThemes(scan.extensions, roots);
  if (contributions.length === 0) return [];

  const loaded = await Promise.all(
    contributions.map(async (contribution) => {
      try {
        const response = await fetchImpl(contribution.themeUrl, {
          signal: options.signal,
        });
        if (!response.ok) {
          log(
            `${contribution.extensionId} icon theme "${contribution.id}" answered ${response.status}`,
          );
          return null;
        }
        return convertContributedIconTheme(contribution, await response.json());
      } catch (error) {
        if (options.signal?.aborted) return null;
        const reason = error instanceof Error ? error.message : String(error);
        log(
          `${contribution.extensionId} icon theme "${contribution.id}" could not load: ${reason}`,
        );
        return null;
      }
    }),
  );

  const themes: IconThemeRecord[] = [];
  const seen = new Set<string>();
  for (const theme of loaded) {
    if (theme === null || seen.has(theme.id)) continue;
    seen.add(theme.id);
    themes.push(theme);
  }
  return themes;
}
