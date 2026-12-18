/**
 * The `when` clause of a contributed keybinding, read the way the runtime's own
 * scanner and parser read it: `&&`, `||`, `!`, parentheses, `true` and
 * `false`, a bare key, and the comparisons `==`, `!=`, `<`, `<=`, `>`, `>=`,
 * `in`, `not in` and `=~`.
 *
 * What the runtime's grammar makes of a clause is taken literally, because a
 * clause is written for that grammar:
 *
 * - a comparison's right side is a literal — `a == b` compares `a`'s value with
 *   the word `b`, never with `b`'s value;
 * - the right side of `in` is the name of a key whose value holds the members —
 *   an array, or an object the left value is a property of;
 * - a value is quoted with single quotes and taken raw, so a double quote is
 *   an ordinary character of a word.
 *
 * A clause this cannot read never holds, so a keybinding written in a dialect
 * ttyx does not speak is never taken. A key nothing set does not hold either;
 * the platform constants the runtime knows — `isMac`, `isWeb` and the rest —
 * hold only when the caller reports them.
 */

type Lookup = (key: string) => unknown;

type Operator = "==" | "!=" | "=~" | "<" | "<=" | ">" | ">=" | "in" | "not in";

type Token =
  | { readonly kind: "and" }
  | { readonly kind: "or" }
  | { readonly kind: "neg" }
  | { readonly kind: "open" }
  | { readonly kind: "close" }
  | { readonly kind: "operator"; readonly operator: Operator }
  /** A word: a context key's name, or the value a comparison names. */
  | { readonly kind: "word"; readonly lexeme: string }
  | { readonly kind: "quoted"; readonly lexeme: string }
  | { readonly kind: "regex"; readonly lexeme: string }
  | { readonly kind: "boolean"; readonly value: boolean };

/** The characters a word holds, as the runtime's scanner reads them. */
const WORD = /[a-zA-Z0-9_<>\-./\\:*?+[\]^,#@;"%$\p{L}-]/u;

/** The flags a pattern literal may carry, as the runtime's scanner reads them. */
const REGEX_FLAG = /[igsmyu]/;

class Unreadable extends Error {}

/** A single-quoted value, which the runtime takes raw, escapes and all. */
function readQuoted(clause: string, start: number): [string, number] {
  const end = clause.indexOf("'", start + 1);
  if (end < 0) throw new Unreadable("a quoted value is not closed");
  return [clause.slice(start + 1, end), end + 1];
}

/**
 * A pattern literal `/…/flags`, whose slashes have to be escaped unless they
 * stand inside a character class.
 */
function readRegex(clause: string, start: number): [string, number] {
  let index = start + 1;
  let escaped = false;
  let inClass = false;
  for (;;) {
    if (index >= clause.length) {
      throw new Unreadable("a pattern literal is not closed");
    }
    const character = clause[index];
    if (escaped) escaped = false;
    else if (character === "/" && !inClass) {
      index += 1;
      break;
    } else if (character === "[") inClass = true;
    else if (character === "\\") escaped = true;
    else if (character === "]") inClass = false;
    index += 1;
  }
  while (index < clause.length && REGEX_FLAG.test(clause[index])) index += 1;
  return [clause.slice(start, index), index];
}

function tokenize(clause: string): readonly Token[] {
  const tokens: Token[] = [];
  let index = 0;
  while (index < clause.length) {
    const character = clause[index];
    if (/\s/.test(character)) {
      index += 1;
      continue;
    }
    if (character === "(" || character === ")") {
      tokens.push({ kind: character === "(" ? "open" : "close" });
      index += 1;
      continue;
    }
    if (character === "!") {
      if (clause.startsWith("!=", index)) {
        tokens.push({ kind: "operator", operator: "!=" });
        index += clause.startsWith("!==", index) ? 3 : 2;
        continue;
      }
      tokens.push({ kind: "neg" });
      index += 1;
      continue;
    }
    if (character === "=") {
      if (clause.startsWith("==", index)) {
        tokens.push({ kind: "operator", operator: "==" });
        index += clause.startsWith("===", index) ? 3 : 2;
        continue;
      }
      if (clause.startsWith("=~", index)) {
        tokens.push({ kind: "operator", operator: "=~" });
        index += 2;
        continue;
      }
      throw new Unreadable("a lone = compares nothing");
    }
    if (character === "<" || character === ">") {
      const equals = clause[index + 1] === "=";
      tokens.push({
        kind: "operator",
        operator:
          character === "<" ? (equals ? "<=" : "<") : equals ? ">=" : ">",
      });
      index += equals ? 2 : 1;
      continue;
    }
    if (character === "&" || character === "|") {
      if (clause[index + 1] !== character) {
        throw new Unreadable(`a lone ${character} joins nothing`);
      }
      tokens.push({ kind: character === "&" ? "and" : "or" });
      index += 2;
      continue;
    }
    if (character === "'") {
      const [lexeme, next] = readQuoted(clause, index);
      tokens.push({ kind: "quoted", lexeme });
      index = next;
      continue;
    }
    if (character === "/") {
      const [lexeme, next] = readRegex(clause, index);
      tokens.push({ kind: "regex", lexeme });
      index = next;
      continue;
    }
    let end = index;
    while (end < clause.length && WORD.test(clause[end])) end += 1;
    if (end === index) throw new Unreadable(`unexpected ${character}`);
    const lexeme = clause.slice(index, end);
    index = end;
    if (lexeme === "true" || lexeme === "false") {
      tokens.push({ kind: "boolean", value: lexeme === "true" });
      continue;
    }
    if (lexeme === "in") {
      tokens.push({ kind: "operator", operator: "in" });
      continue;
    }
    if (lexeme === "not") {
      // `not` is a word only as the start of `not in`; alone it names nothing.
      const next = /^\s*in(?![^\s])/u.exec(clause.slice(index));
      if (!next) throw new Unreadable("a lone not negates nothing");
      tokens.push({ kind: "operator", operator: "not in" });
      index += next[0].length;
      continue;
    }
    tokens.push({ kind: "word", lexeme });
  }
  return tokens;
}

/** The pattern a literal compiles to, or null when it does not compile. */
function patternOf(lexeme: string): RegExp | null {
  const closing = lexeme.lastIndexOf("/");
  if (closing < 1) return null;
  // A pattern that keeps `g` or `y` would carry state from one key to the next.
  const flags = lexeme.slice(closing + 1).replace(/[gy]/gu, "");
  try {
    return new RegExp(lexeme.slice(1, closing), flags);
  } catch {
    return null;
  }
}

/**
 * The pattern a quoted value holds, which the runtime's own error recovery
 * reads: a pattern between two slashes, with an optional `i`.
 */
function quotedPatternOf(lexeme: string): RegExp | null {
  if (lexeme.trim() === "") return null;
  const start = lexeme.indexOf("/");
  const end = lexeme.lastIndexOf("/");
  if (start < 0 || start === end) return null;
  try {
    return new RegExp(
      lexeme.slice(start + 1, end),
      lexeme[end + 1] === "i" ? "i" : "",
    );
  } catch {
    return null;
  }
}

/** Whether a key's value holds, the way a bare key in a clause asks. */
function truthy(value: unknown): boolean {
  return Boolean(value);
}

/** `actual == literal`, compared the way the runtime's loose equality does. */
function equals(actual: unknown, literal: string): boolean {
  if (typeof actual === "string") return actual === literal;
  if (typeof actual === "number") return Number(literal) === actual;
  if (typeof actual === "boolean") {
    return Number(literal) === (actual ? 1 : 0);
  }
  if (actual === null || actual === undefined) return false;
  return String(actual) === literal;
}

/** Whether `item` is one of the members `source` holds. */
function within(item: unknown, source: unknown): boolean {
  if (Array.isArray(source)) return source.includes(item);
  if (
    typeof item === "string" &&
    typeof source === "object" &&
    source !== null
  ) {
    return Object.hasOwn(source, item);
  }
  return false;
}

class Reader {
  #index = 0;

  constructor(
    private readonly tokens: readonly Token[],
    private readonly lookup: Lookup,
  ) {}

  read(): boolean {
    const value = this.#or();
    if (this.#index !== this.tokens.length) {
      throw new Unreadable("the clause goes on past its expression");
    }
    return value;
  }

  #peek(): Token | undefined {
    return this.tokens[this.#index];
  }

  #or(): boolean {
    let value = this.#and();
    while (this.#peek()?.kind === "or") {
      this.#index += 1;
      // Both sides are read, so a clause that cannot be read fails as a whole
      // rather than holding on the side that happens to come first.
      const right = this.#and();
      value = value || right;
    }
    return value;
  }

  #and(): boolean {
    let value = this.#term();
    while (this.#peek()?.kind === "and") {
      this.#index += 1;
      const right = this.#term();
      value = value && right;
    }
    return value;
  }

  #term(): boolean {
    if (this.#peek()?.kind !== "neg") return this.#primary();
    this.#index += 1;
    const token = this.#peek();
    if (token?.kind === "boolean") {
      this.#index += 1;
      return !token.value;
    }
    if (token?.kind === "open") {
      this.#index += 1;
      const value = this.#or();
      this.#close();
      return !value;
    }
    if (token?.kind === "word") {
      this.#index += 1;
      return !truthy(this.lookup(token.lexeme));
    }
    throw new Unreadable("! negates nothing it can read");
  }

  #primary(): boolean {
    const token = this.#peek();
    if (!token) throw new Unreadable("the clause ends early");
    if (token.kind === "boolean") {
      this.#index += 1;
      return token.value;
    }
    if (token.kind === "open") {
      this.#index += 1;
      const value = this.#or();
      this.#close();
      return value;
    }
    if (token.kind !== "word") throw new Unreadable("a clause compares keys");
    this.#index += 1;
    const actual = this.lookup(token.lexeme);
    const operator = this.#peek();
    if (operator?.kind !== "operator") return truthy(actual);
    this.#index += 1;
    switch (operator.operator) {
      case "=~":
        return this.#matches(actual);
      case "in":
        return within(actual, this.lookup(this.#value().lexeme));
      case "not in":
        return !within(actual, this.lookup(this.#value().lexeme));
      case "==":
        return this.#compares(actual, false);
      case "!=":
        return this.#compares(actual, true);
      default:
        return this.#orders(actual, operator.operator);
    }
  }

  /** The value a comparison names; it is a literal, never another key. */
  #value(): { readonly lexeme: string; readonly quoted: boolean } {
    const token = this.#peek();
    if (token?.kind === "word") {
      this.#index += 1;
      return { lexeme: token.lexeme, quoted: false };
    }
    if (token?.kind === "quoted") {
      this.#index += 1;
      return { lexeme: token.lexeme, quoted: true };
    }
    if (token?.kind === "boolean") {
      this.#index += 1;
      return { lexeme: token.value ? "true" : "false", quoted: false };
    }
    throw new Unreadable("a comparison names no value");
  }

  /** `==` and `!=`, where a bare `true` or `false` asks whether the key holds. */
  #compares(actual: unknown, negated: boolean): boolean {
    const { lexeme, quoted } = this.#value();
    if (!quoted && (lexeme === "true" || lexeme === "false")) {
      const holds = lexeme === "true" ? truthy(actual) : !truthy(actual);
      return negated ? !holds : holds;
    }
    const equal = equals(actual, lexeme);
    return negated ? !equal : equal;
  }

  /** The ordering comparisons, which hold only against a number. */
  #orders(actual: unknown, operator: "<" | "<=" | ">" | ">="): boolean {
    const right = Number.parseFloat(this.#value().lexeme);
    if (Number.isNaN(right)) return false;
    const left = Number.parseFloat(String(actual));
    switch (operator) {
      case "<":
        return left < right;
      case "<=":
        return left <= right;
      case ">":
        return left > right;
      default:
        return left >= right;
    }
  }

  #matches(actual: unknown): boolean {
    const token = this.#peek();
    const pattern =
      token?.kind === "regex"
        ? patternOf(token.lexeme)
        : token?.kind === "quoted"
          ? quotedPatternOf(token.lexeme)
          : null;
    if (!pattern) throw new Unreadable("=~ names no pattern");
    this.#index += 1;
    return pattern.test(String(actual));
  }

  #close(): void {
    if (this.#peek()?.kind !== "close") {
      throw new Unreadable("a parenthesis is not closed");
    }
    this.#index += 1;
  }
}

/**
 * The predicate a clause compiles to, read over the context keys the host
 * knows. A clause this cannot read compiles to one that never holds.
 */
export function compileWhen(clause: string): (lookup: Lookup) => boolean {
  let tokens: readonly Token[];
  try {
    tokens = tokenize(clause);
  } catch {
    return () => false;
  }
  // A clause that says nothing, like a keybinding that declares no `when`,
  // holds whenever it is asked.
  if (tokens.length === 0) return () => true;
  return (lookup) => {
    try {
      return new Reader(tokens, lookup).read();
    } catch {
      return false;
    }
  };
}
