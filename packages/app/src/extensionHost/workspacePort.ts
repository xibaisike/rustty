/**
 * The extension host's workspace port over ttyx's own file search: whether the
 * workspace holds a file a `workspaceContains:` activation event names.
 *
 * The file API searches by file name, so a pattern is asked for by its last
 * segment and every candidate it answers is then matched against the whole
 * pattern, relative to the folder the search ran under. What the file API does
 * not list — an entry whose name starts with a dot, and a symlink — cannot be
 * found, so a pattern naming one answers false.
 */

import type { WorkspacePort } from "@ttyx/extension-host";

import { searchWorkspaceFiles } from "../utils/fileApi";

/** The file names one search page asks for; the server clamps it to 1000. */
const PAGE_LIMIT = 1000;

/** How many pages one pattern reads before it gives up on the workspace. */
const MAX_PAGES = 100;

/** How many alternatives one pattern's braces may expand to. */
const MAX_ALTERNATIVES = 32;

/** One compiled pattern segment: a matcher, or the segment that spans any. */
type Segment = RegExp | "**";

/** The matcher for one path segment: `*` and `?` never cross a separator. */
function segmentOf(segment: string): Segment {
  if (segment === "**") return "**";
  const source = segment
    .replace(/[|\\{}()[\]^$+./]/g, "\\$&")
    .replace(/\*/g, "[^/]*")
    .replace(/\?/g, "[^/]");
  // A search matches a name case-insensitively unless it is told otherwise,
  // and ttyx tells it nothing.
  return new RegExp(`^${source}$`, "iu");
}

/** The segments of a pattern, without the separators and `.` it repeats. */
function segmentsOf(pattern: string): readonly string[] {
  return pattern
    .split("/")
    .filter((segment) => segment !== "" && segment !== ".");
}

function matches(
  pattern: readonly Segment[],
  path: readonly string[],
): boolean {
  if (pattern.length === 0) return path.length === 0;
  const [head, ...rest] = pattern;
  if (head === "**") {
    // A spanning segment matches no directory as well as every one of them.
    for (let index = 0; index <= path.length; index += 1) {
      if (matches(rest, path.slice(index))) return true;
    }
    return false;
  }
  if (path.length === 0) return false;
  return head.test(path[0]) && matches(rest, path.slice(1));
}

/** The index of the brace group that opens at `open`, or -1. */
function closingBrace(pattern: string, open: number): number {
  let depth = 0;
  for (let index = open; index < pattern.length; index += 1) {
    if (pattern[index] === "{") depth += 1;
    else if (pattern[index] === "}" && --depth === 0) return index;
  }
  return -1;
}

/** The alternatives of a brace group, split at its own commas. */
function alternativesOf(group: string): readonly string[] {
  const alternatives: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index <= group.length; index += 1) {
    const character = group[index];
    if (character === "{") depth += 1;
    else if (character === "}") depth -= 1;
    else if ((character === "," && depth === 0) || index === group.length) {
      alternatives.push(group.slice(start, index));
      start = index + 1;
    }
  }
  return alternatives;
}

/**
 * The pattern with its brace groups expanded, so `*.{ts,js}` is asked for as
 * `*.ts` and `*.js`. A pattern that would expand past the limit, or whose
 * braces are unbalanced, is left as it is.
 */
function expandBraces(pattern: string): readonly string[] {
  const open = pattern.indexOf("{");
  if (open === -1) return [pattern];
  const close = closingBrace(pattern, open);
  if (close === -1) return [pattern];
  const expanded: string[] = [];
  for (const alternative of alternativesOf(pattern.slice(open + 1, close))) {
    const rest =
      pattern.slice(0, open) + alternative + pattern.slice(close + 1);
    for (const candidate of expandBraces(rest)) {
      expanded.push(candidate);
      if (expanded.length > MAX_ALTERNATIVES) return [pattern];
    }
  }
  return expanded;
}

/** The path of a file relative to the folder the search ran under. */
function relativeTo(folder: string, path: string): string | null {
  if (folder === "") return path;
  return path.startsWith(`${folder}/`) ? path.slice(folder.length + 1) : null;
}

async function exists(
  project: string,
  folder: string,
  pattern: string,
): Promise<boolean> {
  const segments = segmentsOf(pattern);
  if (segments.length === 0) return false;
  const compiled = segments.map(segmentOf);
  // The file API searches names; a pattern that ends in a spanning segment
  // asks for every name and leaves the whole pattern to decide.
  const last = segments[segments.length - 1];
  const name = last === "**" ? "*" : last;

  let cursor: string | undefined;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await searchWorkspaceFiles(project, name, folder, {
      limit: PAGE_LIMIT,
      cursor,
    });
    for (const file of result.files) {
      const relative = relativeTo(folder, file.path);
      if (relative !== null && matches(compiled, relative.split("/"))) {
        return true;
      }
    }
    if (result.complete || !result.nextCursor) return false;
    cursor = result.nextCursor;
  }
  return false;
}

/**
 * The port over one project's file API.
 *
 * The project is fixed for the port's lifetime: the extension host's
 * workspace folder is that project's root, so the search must run against
 * the same root the workspace names.
 */
export function createWorkspacePort(project: string): WorkspacePort {
  return {
    async checkExists(folders, includes) {
      for (const folder of folders) {
        for (const include of includes) {
          for (const pattern of expandBraces(include)) {
            if (await exists(project, folder, pattern)) return true;
          }
        }
      }
      return false;
    },
  };
}
