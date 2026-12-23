const VERSION = /^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:[-+][0-9A-Za-z.-]+)?$/;
const WILDCARD = /^[*xX]$/;
function parseVersion(text) {
  const match = VERSION.exec(text.trim());
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: match[2] === void 0 ? 0 : Number(match[2]),
    patch: match[3] === void 0 ? 0 : Number(match[3])
  };
}
function compare(left, right) {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}
function atLeast(version) {
  return { op: ">=", version };
}
function below(version) {
  return { op: "<", version };
}
function expandComparator(token) {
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
  const pinned = wildcardAt === -1 ? parts.length : wildcardAt;
  const version = parseVersion(
    parts.map((part, index) => wildcardAt !== -1 && index >= wildcardAt ? "0" : part).join(".")
  );
  if (!version) return null;
  if (op === ">=" || op === ">" || op === "<=" || op === "<" || op === "=") {
    return [{ op, version }];
  }
  if (op === "^") {
    const upper2 = version.major > 0 ? { major: version.major + 1, minor: 0, patch: 0 } : version.minor > 0 ? { major: 0, minor: version.minor + 1, patch: 0 } : { major: 0, minor: 0, patch: version.patch + 1 };
    return [atLeast(version), below(upper2)];
  }
  if (op === "~") {
    const upper2 = pinned <= 1 ? { major: version.major + 1, minor: 0, patch: 0 } : { major: version.major, minor: version.minor + 1, patch: 0 };
    return [atLeast(version), below(upper2)];
  }
  if (pinned === 3) return [{ op: "=", version }];
  const upper = pinned === 1 ? { major: version.major + 1, minor: 0, patch: 0 } : { major: version.major, minor: version.minor + 1, patch: 0 };
  return [atLeast(version), below(upper)];
}
function expandHyphenRange(part) {
  const match = /^(\S+)\s+-\s+(\S+)$/.exec(part.trim());
  if (!match) return null;
  const lower = parseVersion(match[1]);
  const upper = parseVersion(match[2]);
  if (!lower || !upper) return null;
  const upperParts = match[2].replace(/^v/, "").split(".");
  if (upperParts.length < 3) {
    const next = upperParts.length === 1 ? { major: upper.major + 1, minor: 0, patch: 0 } : { major: upper.major, minor: upper.minor + 1, patch: 0 };
    return [atLeast(lower), below(next)];
  }
  return [atLeast(lower), { op: "<=", version: upper }];
}
function satisfies(bounds, version) {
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
function engineCovers(range, version) {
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
    const bounds = hyphen ?? [];
    for (const token of tokens) {
      const expanded = expandComparator(token);
      if (!expanded) return null;
      bounds.push(...expanded);
    }
    if (satisfies(bounds, runtime)) matched = true;
  }
  return matched;
}
export {
  engineCovers
};
