/**
 * File-suffix routing (file-explorer delta): which editor opens a file, and
 * where a newly opened surface is homed.
 *
 * A suffix matches when the basename equals it or ends with `.` + suffix,
 * case-insensitively. The longest matching suffix wins, so `spec.md` beats
 * `md`, and a basename rule (`Makefile`) only matches itself.
 */

export const FILE_EDITORS = ["monaco", "vim", "notebook"] as const;
export type FileEditor = (typeof FILE_EDITORS)[number];

export const OPEN_AREAS = [
  "center",
  "right",
  "left",
  "bottom",
  "float",
] as const;
export type OpenArea = (typeof OPEN_AREAS)[number];

export const DEFAULT_OPEN_AREA: OpenArea = "center";
export const MAX_ROUTING_RULES = 100;
export const MAX_SUFFIX_LENGTH = 64;

export interface FileRoutingRule {
  suffix: string;
  editor: FileEditor;
}

export type RoutingError =
  | "empty"
  | "too-long"
  | "separator"
  | "whitespace"
  | "wildcard"
  | "duplicate"
  | "limit";

export function isFileEditor(value: unknown): value is FileEditor {
  return (
    typeof value === "string" &&
    (FILE_EDITORS as readonly string[]).includes(value)
  );
}

export function isOpenArea(value: unknown): value is OpenArea {
  return (
    typeof value === "string" &&
    (OPEN_AREAS as readonly string[]).includes(value)
  );
}

/**
 * Drop leading dots so `.py` and `py` name the same rule; the stored suffix
 * never starts with a dot.
 */
export function normalizeSuffix(raw: string): string {
  return raw.replace(/^\.+/, "");
}

/**
 * Reject a suffix the spec calls invalid. `existing` is compared
 * case-insensitively; pass the list the new rule would join.
 */
export function validateSuffix(
  raw: string,
  existing: readonly FileRoutingRule[],
  limit = MAX_ROUTING_RULES,
): RoutingError | null {
  const suffix = normalizeSuffix(raw);
  if (suffix === "") return "empty";
  if (suffix.length > MAX_SUFFIX_LENGTH) return "too-long";
  if (suffix.includes("/") || suffix.includes("\\")) return "separator";
  if (/\s/.test(suffix)) return "whitespace";
  if (suffix.includes("*") || suffix.includes("?")) return "wildcard";
  const lower = suffix.toLowerCase();
  if (existing.some((rule) => rule.suffix.toLowerCase() === lower)) {
    return "duplicate";
  }
  if (existing.length >= limit) return "limit";
  return null;
}

export function routingErrorMessage(error: RoutingError): string {
  switch (error) {
    case "empty":
      return "Enter a suffix, for example py or spec.md.";
    case "too-long":
      return `Suffixes are limited to ${MAX_SUFFIX_LENGTH} characters.`;
    case "separator":
      return "A suffix can't contain a path separator.";
    case "whitespace":
      return "A suffix can't contain whitespace.";
    case "wildcard":
      return "A suffix can't contain * or ?.";
    case "duplicate":
      return "That suffix already has a rule.";
    case "limit":
      return `The rule list is limited to ${MAX_ROUTING_RULES} entries.`;
  }
}

export function basenameOf(path: string): string {
  const normalized = path.replace(/\\/g, "/");
  return normalized.slice(normalized.lastIndexOf("/") + 1);
}

/** The match length of `suffix` against `basename`, or -1 for no match. */
export function matchLength(basename: string, suffix: string): number {
  const name = basename.toLowerCase();
  const needle = normalizeSuffix(suffix).toLowerCase();
  if (needle === "") return -1;
  if (name === needle) return needle.length;
  if (name.endsWith(`.${needle}`)) return needle.length;
  return -1;
}

/** The editor for `path`; the longest matching suffix wins, Monaco otherwise. */
export function resolveEditor(
  path: string,
  rules: readonly FileRoutingRule[],
): FileEditor {
  const basename = basenameOf(path);
  let winner: FileRoutingRule | null = null;
  let best = -1;
  for (const rule of rules) {
    const length = matchLength(basename, rule.suffix);
    if (length > best) {
      best = length;
      winner = rule;
    }
  }
  return winner?.editor ?? "monaco";
}
