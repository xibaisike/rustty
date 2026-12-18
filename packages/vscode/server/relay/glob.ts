// Document selector matching, mirroring the extension host's scoring rules for
// the parts a relay can observe: scheme, language and glob pattern.
import { asObject } from "@ttyx/vscode-protocol";

const compiled = new Map<string, RegExp>();

export interface DocumentCandidate {
  scheme: string;
  path: string;
  languageId: string;
}

function globSource(glob: string): string {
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

function closingBrace(glob: string, start: number): number {
  let depth = 0;
  for (let index = start; index < glob.length; index++) {
    if (glob[index] === "{") depth++;
    else if (glob[index] === "}" && --depth === 0) return index;
  }
  return -1;
}

function splitAlternatives(text: string): string[] {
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

export function globToRegExp(glob: string): RegExp {
  const cached = compiled.get(glob);
  if (cached) return cached;
  const expression = new RegExp(`^${globSource(glob)}$`);
  compiled.set(glob, expression);
  return expression;
}

function matchesPattern(pattern: unknown, path: string): boolean {
  if (typeof pattern === "string") return globToRegExp(pattern).test(path);
  const record = asObject(pattern);
  if (!record) return false;
  const baseUri = asObject(record.baseUri);
  const base =
    (record.base as string | undefined) ?? (baseUri?.path as string) ?? "";
  const trimmed = base.replace(/\/+$/, "");
  const glob = (record.pattern ?? "") as string;
  if (!trimmed) return globToRegExp(glob).test(path);
  if (path !== trimmed && !path.startsWith(`${trimmed}/`)) return false;
  return globToRegExp(glob).test(
    path.slice(trimmed.length).replace(/^\/+/, ""),
  );
}

export function matchesSelector(
  selector: unknown,
  candidate: DocumentCandidate,
): boolean {
  if (Array.isArray(selector))
    return selector.some((entry) => matchesSelector(entry, candidate));
  if (typeof selector === "string")
    return selector === "*" || selector === candidate.languageId;
  const record = asObject(selector);
  if (!record) return false;
  if (record.notebookType) return false;
  if (
    record.scheme &&
    record.scheme !== "*" &&
    record.scheme !== candidate.scheme
  )
    return false;
  if (
    record.language &&
    record.language !== "*" &&
    record.language !== candidate.languageId
  )
    return false;
  if (record.pattern && !matchesPattern(record.pattern, candidate.path))
    return false;
  return true;
}
