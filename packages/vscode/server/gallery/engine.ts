/**
 * Whether an extension's declared `engines.vscode` range covers the runtime
 * ttyx hosts. Manifests use the range shapes VS Code itself accepts; anything
 * this cannot read answers `null` — unknown — rather than a guess, because a
 * row that claims "incompatible" on a range it misread is worse than one that
 * says it does not know.
 */

export type EngineVerdict = true | false | null;

interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
}

interface Bound {
  readonly op: ">=" | ">" | "<=" | "<" | "=";
  readonly version: Version;
}

const VERSION = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+][0-9A-Za-z.-]+)?$/;
const WILDCARD = /^[*xX]$/;

function parseVersion(text: string): Version | null {
  const match = VERSION.exec(text.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: match[2] === undefined ? 0 : Number(match[2]),
    patch: match[3] === undefined ? 0 : Number(match[3]),
  };
}

function compare(left: Version, right: Version): number {
  return (
    left.major - right.major || left.minor - right.minor || left.patch - right.patch
  );
}

function atLeast(version: Version): Bound {
  return { op: ">=", version };
}

function below(version: Version): Bound {
  return { op: "<", version };
}

/**
 * One comparator, expanded to the bounds it stands for. A partial version and
 * a wildcard both name a range rather than a point, and `^` and `~` widen
 * upward only as far as their own semantics allow.
 */
function expandComparator(token: string): Bound[] | null {
  const text = token.trim();
  if (text === "" || WILDCARD.test(text)) return [];

  const operator = /^(>=|<=|>|<|=|\^|~)?\s*(.+)$/.exec(text);
  if (!operator) return null;
  const [, op = "", rest = ""] = operator;
  const parts = rest.replace(/^v/, "").split(".");
  if (parts.length > 3) return null;
  const wildcardAt = parts.findIndex((part) => WILDCARD.test(part));
  if (wildcardAt === 0) return null;
  if (wildcardAt !== -1 && parts.slice(wildcardAt).some((part) => !WILDCARD.test(part)))
    return null;
  // How many components the comparator pins; a wildcard ends that run.
  const pinned = wildcardAt === -1 ? parts.length : wildcardAt;
  const version = parseVersion(
    parts
      .map((part, index) => (wildcardAt !== -1 && index >= wildcardAt ? "0" : part))
      .join("."),
  );
  if (!version) return null;

  if (op === ">=" || op === ">" || op === "<=" || op === "<" || op === "=") {
    return [{ op, version }];
  }
  if (op === "^") {
    const upper =
      version.major > 0
        ? { major: version.major + 1, minor: 0, patch: 0 }
        : version.minor > 0
          ? { major: 0, minor: version.minor + 1, patch: 0 }
          : { major: 0, minor: 0, patch: version.patch + 1 };
    return [atLeast(version), below(upper)];
  }
  if (op === "~") {
    const upper =
      pinned <= 1
        ? { major: version.major + 1, minor: 0, patch: 0 }
        : { major: version.major, minor: version.minor + 1, patch: 0 };
    return [atLeast(version), below(upper)];
  }
  if (pinned === 3) return [{ op: "=", version }];
  // `1.2`, `1.2.x` and `1` each name the versions that start with what they
  // spell out, which is how a manifest means "any 1.2".
  const upper =
    pinned === 1
      ? { major: version.major + 1, minor: 0, patch: 0 }
      : { major: version.major, minor: version.minor + 1, patch: 0 };
  return [atLeast(version), below(upper)];
}

/** `1.2.3 - 1.5.0`, the one comparator that spans whitespace. */
function expandHyphenRange(part: string): Bound[] | null {
  const match = /^(\S+)\s+-\s+(\S+)$/.exec(part.trim());
  if (!match) return null;
  const lower = parseVersion(match[1]);
  const upper = parseVersion(match[2]);
  if (!lower || !upper) return null;
  const upperParts = match[2].replace(/^v/, "").split(".");
  if (upperParts.length < 3) {
    const next =
      upperParts.length === 1
        ? { major: upper.major + 1, minor: 0, patch: 0 }
        : { major: upper.major, minor: upper.minor + 1, patch: 0 };
    return [atLeast(lower), below(next)];
  }
  return [atLeast(lower), { op: "<=", version: upper }];
}

function satisfies(bounds: Bound[], version: Version): boolean {
  return bounds.every(({ op, version: bound }) => {
    const order = compare(version, bound);
    switch (op) {
      case ">=":
        return order >= 0;
      case ">":
        return order > 0;
      case "<=":
        return order <= 0;
      case "<":
        return order < 0;
      case "=":
        return order === 0;
    }
  });
}

/**
 * `true` when `range` covers `version`, `false` when it does not, and `null`
 * when either side cannot be read. An absent range is the caller's business:
 * the runtime installs an extension that declares no engine at all.
 */
export function engineCovers(range: unknown, version: unknown): EngineVerdict {
  if (typeof range !== "string" || typeof version !== "string") return null;
  const runtime = parseVersion(version);
  if (!runtime) return null;
  const trimmed = range.trim();
  if (trimmed === "") return null;

  let matched = false;
  for (const part of trimmed.split("||")) {
    const hyphen = expandHyphenRange(part);
    const tokens = hyphen ? [] : part.trim().split(/\s+/).filter(Boolean);
    if (!hyphen && tokens.length === 0) return null;
    const bounds: Bound[] = hyphen ?? [];
    for (const token of tokens) {
      const expanded = expandComparator(token);
      if (!expanded) return null;
      bounds.push(...expanded);
    }
    if (satisfies(bounds, runtime)) matched = true;
  }
  return matched;
}
