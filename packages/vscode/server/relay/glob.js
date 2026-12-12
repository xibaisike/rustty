// Document selector matching, mirroring the extension host's scoring rules for
// the parts a relay can observe: scheme, language and glob pattern.
const compiled = new Map();

function globSource(glob) {
  let source = "";
  for (let index = 0; index < glob.length; index++) {
    const character = glob[index];
    if (character === "*") {
      if (glob[index + 1] === "*") {
        if (glob[index + 2] === "/") {
          source += "(?:[^/]*/)*";
          index += 2;
        } else {
          source += ".*";
          index += 1;
        }
      } else {
        source += "[^/]*";
      }
      continue;
    }
    if (character === "?") {
      source += "[^/]";
      continue;
    }
    if (character === "[") {
      const close = glob.indexOf("]", index + 1);
      const body = close > index ? glob.slice(index + 1, close) : null;
      if (body && !body.includes("/")) {
        source += `[${body.startsWith("!") ? `^${body.slice(1)}` : body}]`;
        index = close;
        continue;
      }
      source += "\\[";
      continue;
    }
    if (character === "{") {
      const close = closingBrace(glob, index);
      if (close > index) {
        const alternatives = splitAlternatives(glob.slice(index + 1, close));
        source += `(?:${alternatives.map(globSource).join("|")})`;
        index = close;
        continue;
      }
      source += "\\{";
      continue;
    }
    source += character.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return source;
}

function closingBrace(glob, start) {
  let depth = 0;
  for (let index = start; index < glob.length; index++) {
    if (glob[index] === "{") depth++;
    else if (glob[index] === "}" && --depth === 0) return index;
  }
  return -1;
}

function splitAlternatives(text) {
  const parts = [];
  let depth = 0;
  let current = "";
  for (const character of text) {
    if (character === "{") depth++;
    if (character === "}") depth--;
    if (character === "," && depth === 0) {
      parts.push(current);
      current = "";
      continue;
    }
    current += character;
  }
  parts.push(current);
  return parts;
}

export function globToRegExp(glob) {
  const cached = compiled.get(glob);
  if (cached) return cached;
  const expression = new RegExp(`^${globSource(glob)}$`);
  compiled.set(glob, expression);
  return expression;
}

function matchesPattern(pattern, path) {
  if (typeof pattern === "string") return globToRegExp(pattern).test(path);
  if (!pattern || typeof pattern !== "object") return false;
  const base = pattern.base ?? pattern.baseUri?.path ?? "";
  const trimmed = base.replace(/\/+$/, "");
  if (!trimmed) return globToRegExp(pattern.pattern ?? "").test(path);
  if (path !== trimmed && !path.startsWith(`${trimmed}/`)) return false;
  return globToRegExp(pattern.pattern ?? "").test(
    path.slice(trimmed.length).replace(/^\/+/, ""),
  );
}

export function matchesSelector(selector, candidate) {
  if (Array.isArray(selector))
    return selector.some((entry) => matchesSelector(entry, candidate));
  if (typeof selector === "string")
    return selector === "*" || selector === candidate.languageId;
  if (!selector || typeof selector !== "object") return false;
  if (selector.notebookType) return false;
  if (
    selector.scheme &&
    selector.scheme !== "*" &&
    selector.scheme !== candidate.scheme
  )
    return false;
  if (
    selector.language &&
    selector.language !== "*" &&
    selector.language !== candidate.languageId
  )
    return false;
  if (selector.pattern && !matchesPattern(selector.pattern, candidate.path))
    return false;
  return true;
}
