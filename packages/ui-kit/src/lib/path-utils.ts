// derived from: openchamber/packages/ui/src/lib/path-utils.ts @ 2b94db847
// The path helpers the surfaces need: normalization and the disambiguating
// folders that tell apart same-named rows. The rest of upstream's path-utils
// surface (absolute/relative conversion, directory containment) stays there.
export const normalizeFilePath = (value: string | null | undefined): string => {
  if (typeof value !== 'string') {
    return '';
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }

  const withSlashes = trimmed.replace(/\\/g, '/');
  // A markdown href can carry a bare Windows drive reference in RFC 8089
  // E.2.1 form (`/C:/...`); Windows would read the leading slash as part of
  // the path (`C:\C:\...`). Drop it the same way a `file:///C:/` URL is
  // handled. UNC (`//server/share`) and `\\?\` device paths keep their prefix.
  const withoutDriveSlash = /^\/[A-Za-z]:\//.test(withSlashes) ? withSlashes.slice(1) : withSlashes;
  const hadUncPrefix = withoutDriveSlash.startsWith('//');
  let normalized = withoutDriveSlash.replace(/\/+/g, '/');

  if (hadUncPrefix && !normalized.startsWith('//')) {
    normalized = `/${normalized}`;
  }

  const isUnixRoot = normalized === '/';
  const isWindowsDriveRoot = /^[A-Za-z]:\/$/.test(normalized);
  if (!isUnixRoot && !isWindowsDriveRoot) {
    normalized = normalized.replace(/\/+$/, '');
  }

  return normalized;
};

const splitPathParts = (value: string): string[] => value.split('/').filter(Boolean);

export interface PathCrumb {
  /** The path down to and including this segment. */
  path: string;
  /** The segment's own name. */
  name: string;
}

/** Crumbs for a path: its segments, each paired with the path walked so far. */
export const splitPathIntoCrumbs = (value: string | null | undefined): PathCrumb[] => {
  const segments = splitPathParts(normalizeFilePath(value));
  const crumbs: PathCrumb[] = [];
  let walked = '';
  for (const name of segments) {
    walked = walked ? `${walked}/${name}` : name;
    crumbs.push({ path: walked, name });
  }
  return crumbs;
};

const sameParts = (a: readonly string[], b: readonly string[]): boolean => (
  a.length === b.length && a.every((part, index) => part === b[index])
);

/**
 * Folders that tell apart rows sharing a name, keyed by the given path.
 * Each path gets the shortest run of its closest folders no other same-named
 * path ends with ("docs", "ui/src"). Files with a unique name, and a file that
 * has no folders of its own (the project root), get no entry. Pass paths
 * relative to the project, or the whole absolute path becomes the folder.
 */
export const getDisambiguatingFolders = (paths: readonly string[]): Map<string, string> => {
  const byName = new Map<string, { path: string; folders: string[] }[]>();
  for (const path of new Set(paths)) {
    const parts = splitPathParts(normalizeFilePath(path));
    const name = parts.pop();
    if (!name) continue;
    const group = byName.get(name) ?? [];
    group.push({ path, folders: parts });
    byName.set(name, group);
  }

  const result = new Map<string, string>();
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    for (const entry of group) {
      const { folders } = entry;
      let depth = 1;
      while (depth < folders.length) {
        const tail = folders.slice(-depth);
        const clashes = group.some((other) => other !== entry && sameParts(other.folders.slice(-depth), tail));
        if (!clashes) break;
        depth += 1;
      }
      if (folders.length > 0) {
        result.set(entry.path, folders.slice(-depth).join('/'));
      }
    }
  }
  return result;
};

/** Kit-side (no upstream counterpart): directory a path sits in, as the row's
 * trailing meta ("packages/ui"). */
export const getParentDirectory = (value: string | null | undefined): string => {
  const parts = splitPathParts(normalizeFilePath(value));
  parts.pop();
  return parts.join('/');
};
