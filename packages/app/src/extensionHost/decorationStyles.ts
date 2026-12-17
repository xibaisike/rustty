/**
 * The CSS behind an extension's decoration types (change
 * add-browser-extension-host, task 6.1). Monaco decorates with class names
 * rather than colors, so a decoration's render options become one scoped rule
 * per style; the rules live in a single style element this module owns.
 *
 * Extension-supplied values are untrusted: a value that could end the
 * declaration, the rule or the element is dropped rather than escaped.
 */

const STYLE_PROPERTIES: Readonly<Record<string, string>> = {
  backgroundColor: "background-color",
  color: "color",
  border: "border",
  outline: "outline",
  fontStyle: "font-style",
  fontWeight: "font-weight",
  textDecoration: "text-decoration",
  opacity: "opacity",
  letterSpacing: "letter-spacing",
};

/** Characters that could close the declaration, the rule or the element. */
const UNSAFE = /[{}<>;\\]/;

/** How many distinct styles stay in the sheet; past it, unregistered styles go. */
const LIMIT = 256;

const BLANK: DecorationStyle = {
  inlineClassName: "",
  className: "",
  isWholeLine: false,
  overviewRulerColor: null,
  before: null,
  after: null,
};

const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : {};

const safeValue = (value: unknown): string | null => {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string" || value === "" || UNSAFE.test(value)) {
    return null;
  }
  return value;
};

function declarations(options: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [key, property] of Object.entries(STYLE_PROPERTIES)) {
    const value = safeValue(options[key]);
    if (value !== null) parts.push(`${property}:${value}`);
  }
  return parts.join(";");
}

export interface DecorationAttachment {
  readonly content: string;
  readonly inlineClassName: string;
}

export interface DecorationStyle {
  /** The class an inline decoration carries; empty when the style paints nothing. */
  readonly inlineClassName: string;
  /** The class a whole-line decoration carries. */
  readonly className: string;
  readonly isWholeLine: boolean;
  readonly overviewRulerColor: string | null;
  readonly before: DecorationAttachment | null;
  readonly after: DecorationAttachment | null;
}

interface Entry {
  readonly style: DecorationStyle;
  readonly css: string;
  uses: number;
}

/** The styles the mounted editors' decorations are rendered with. */
export class DecorationStyles {
  #entries = new Map<string, Entry>();
  #element: HTMLStyleElement | null = null;
  #sequence = 0;

  /** The style a decoration's options render with. */
  styleFor(options: unknown): DecorationStyle {
    const key = JSON.stringify(options ?? null);
    const existing = this.#entries.get(key);
    if (existing) return existing.style;
    if (this.#entries.size >= LIMIT) this.#prune();
    if (this.#entries.size >= LIMIT) return BLANK;
    return this.#create(key, options).style;
  }

  /** Keeps a registered decoration type's style until it is released. */
  retain(options: unknown): void {
    const key = JSON.stringify(options ?? null);
    const entry = this.#entries.get(key) ?? this.#create(key, options);
    entry.uses += 1;
  }

  /** Releases one use of a style; its rule goes when nothing uses it. */
  release(options: unknown): void {
    const key = JSON.stringify(options ?? null);
    const entry = this.#entries.get(key);
    if (!entry) return;
    entry.uses -= 1;
    if (entry.uses > 0) return;
    this.#entries.delete(key);
    this.#render();
  }

  /** Test seam: drop every rule. */
  __resetForTests(): void {
    this.#entries.clear();
    this.#element?.remove();
    this.#element = null;
  }

  #create(key: string, options: unknown): Entry {
    const source = record(options);
    const id = `ttyx-extension-decoration-${++this.#sequence}`;
    const inline = declarations(source);
    const before = attachment(source.before, `${id}-before`);
    const after = attachment(source.after, `${id}-after`);
    const style: DecorationStyle = {
      inlineClassName: inline === "" ? "" : id,
      className: inline === "" ? "" : `${id}-line`,
      isWholeLine: source.isWholeLine === true,
      overviewRulerColor: safeValue(source.overviewRulerColor),
      before: before && {
        content: before.content,
        inlineClassName: before.inlineClassName,
      },
      after: after && {
        content: after.content,
        inlineClassName: after.inlineClassName,
      },
    };
    const rules = [
      inline === "" ? "" : `.${id}{${inline}}`,
      inline === "" ? "" : `.${id}-line{${inline}}`,
      before?.css ?? "",
      after?.css ?? "",
    ].filter((rule) => rule !== "");
    const entry: Entry = { style, css: rules.join("\n"), uses: 0 };
    this.#entries.set(key, entry);
    this.#render();
    return entry;
  }

  /** Drops the styles no decoration type holds; live decorations keep their
   * class names, so they render unstyled rather than with stale rules. */
  #prune(): void {
    for (const [key, entry] of [...this.#entries]) {
      if (entry.uses === 0) this.#entries.delete(key);
    }
    this.#render();
  }

  #render(): void {
    if (typeof document === "undefined") return;
    if (this.#entries.size === 0) {
      this.#element?.remove();
      this.#element = null;
      return;
    }
    const element = this.#element ?? document.createElement("style");
    element.dataset.ttyxExtensionDecorations = "";
    element.textContent = [...this.#entries.values()]
      .map((entry) => entry.css)
      .join("\n");
    if (!element.isConnected) document.head.append(element);
    this.#element = element;
  }
}

function attachment(
  value: unknown,
  className: string,
): (DecorationAttachment & { css: string }) | null {
  const source = record(value);
  const content =
    typeof source.contentText === "string" ? source.contentText : null;
  if (content === null) return null;
  const text = declarations(source);
  return {
    content,
    inlineClassName: className,
    css: text === "" ? "" : `.${className}{${text}}`,
  };
}
