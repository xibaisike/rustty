// What an extension status item puts on screen: VS Code codicons in its text
// and tooltip, the tooltip's `command:` links as hover-popover entries, and
// its theme colors. The kit owns the strip and the popover; this module only
// resolves what an extension's `createStatusBarItem` entry says into them.

import { Icon, type IconName } from "@ttyx/ui-kit";
import type { ReactElement, ReactNode } from "react";
import type { LspStatusBarTooltip } from "../../lsp/sessionManager";

/** Codicons with a kit sprite counterpart. Unmapped codicons still keep their
 * exact id for product icon themes; without one they render as nothing. */
const CODICONS: Record<string, IconName> = {
  account: "user",
  add: "add",
  check: "check",
  "close-all": "close",
  code: "file-code",
  "collapse-all": "fullscreen-exit",
  "compare-changes": "swap-box",
  console: "terminal-box",
  copy: "file-copy",
  "debug-restart": "restart",
  edit: "pencil",
  error: "close",
  "expand-all": "fullscreen",
  files: "file-list-3",
  folder: "folder-2",
  "folder-opened": "folder-open",
  gear: "settings",
  lightbulb: "sun",
  play: "arrow-right-s",
  "symbol-file": "file-2",
  "symbol-folder": "folder-2",
  "symbol-string": "braces",
  "git-branch": "git-branch",
  info: "information",
  "link-external": "external-link",
  "list-flat": "file-list-3",
  "list-tree": "node-tree",
  loading: "loader",
  "new-file": "file-add",
  "new-folder": "folder-add",
  pass: "check",
  pencil: "pencil",
  person: "user",
  refresh: "restart",
  repl: "terminal-box",
  rocket: "tty",
  save: "save",
  search: "search",
  settings: "settings",
  "settings-gear": "settings",
  "source-control": "git-branch",
  "stop-circle": "close",
  sync: "restart",
  tag: "price-tag-3",
  terminal: "terminal-box",
  trash: "delete-bin-6",
  warning: "error-warning",
};

const CODICON = /\$\(([^)]*)\)/g;

/** One codicon's sprite fallback, exact codicon id, and animation flag. */
export function codiconIcon(
  source: string,
): { icon: IconName | null; codicon: string; spin: boolean } | null {
  const [rawName = "", ...modifiers] = source.split("~");
  if (!rawName) return null;
  return {
    icon: CODICONS[rawName] ?? null,
    codicon: rawName,
    spin: modifiers.includes("spin"),
  };
}

/** The icons a text leads with, as the strip's icon slot: VS Code puts them
 * before the words (`$(loading~spin) rust-analyzer`). */
export function leadingIcons(text: string): ReactNode {
  const icons: ReactElement[] = [];
  let cursor = 0;
  for (const match of text.matchAll(CODICON)) {
    const before = text.slice(cursor, match.index);
    // Anything but whitespace ends the run of leading icons.
    if (before.trim() !== "") break;
    const resolved = codiconIcon(match[1] ?? "");
    if (!resolved) break;
    icons.push(
      <Icon
        key={`${match.index}-${match[1]}`}
        name={resolved.icon ?? undefined}
        codicon={resolved.codicon}
        className={resolved.spin ? "size-3.5 animate-spin" : "size-3.5"}
      />,
    );
    cursor = match.index + match[0].length;
  }
  return icons.length > 0 ? icons : null;
}

/** A text with its codicons removed: the strip's label is plain words. */
export function labelText(text: string): string {
  return text.replace(CODICON, "").trim();
}

/** A text as nodes, codicons inline — for popover rows, which take children. */
function inlineText(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let index = 0;
  for (const match of text.matchAll(CODICON)) {
    if (match.index > cursor) nodes.push(text.slice(cursor, match.index));
    const resolved = codiconIcon(match[1] ?? "");
    nodes.push(
      resolved ? (
        <Icon
          key={`${keyPrefix}-${index}`}
          name={resolved.icon ?? undefined}
          codicon={resolved.codicon}
          className={resolved.spin ? "size-3.5 animate-spin" : "size-3.5"}
        />
      ) : null,
    );
    cursor = match.index + match[0].length;
    index += 1;
  }
  if (cursor < text.length) nodes.push(text.slice(cursor));
  return nodes;
}

const LINK = /\[([^\]]*)\]\(([^)]*)\)/g;
const LINK_TITLE = /\s+"([^"]*)"\s*$/;

/** A `command:` link's id, its hover title, and its arguments. VS Code
 * encodes arguments as the URI query of a JSON array. */
function commandLink(
  target: string,
): { id: string; arguments?: unknown[]; title?: string } | null {
  const titled = LINK_TITLE.exec(target);
  const rest = titled ? target.slice(0, titled.index) : target;
  if (!rest.startsWith("command:")) return null;
  const [id, query] = rest.slice("command:".length).split("?", 2);
  if (!id) return null;
  const title = titled?.[1];
  if (query === undefined) return { id, title };
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(query));
    return Array.isArray(parsed)
      ? { id, arguments: parsed, title }
      : { id, title };
  } catch {
    return { id, title };
  }
}

/** Whether the extension declared this command link runnable — `isTrusted`
 * true, or the link's id among the commands it allowed. */
function isTrusted(tooltip: LspStatusBarTooltip, id: string): boolean {
  return tooltip.trusted || (tooltip.trustedCommands?.includes(id) ?? false);
}

const ROW = "typography-ui-label text-muted-foreground";
const LINK_ROW =
  "flex w-full items-center gap-2 rounded px-1 py-0.5 text-left typography-ui-label text-foreground hover:bg-[var(--interactive-hover)]";

/**
 * An item's tooltip as its hover popover: `command:` links the extension
 * trusted become buttons that run the command, a `---` rule becomes a
 * divider, and every other line reads as the text it is. Untrusted links stay
 * inert, as VS Code renders them.
 */
export function ExtStatusBarTooltip({
  tooltip,
  onCommand,
}: {
  tooltip: LspStatusBarTooltip;
  onCommand: (command: { id: string; arguments?: readonly unknown[] }) => void;
}): ReactElement | null {
  const rows: ReactElement[] = [];
  let row = 0;
  const nextKey = () => `row-${row++}`;
  for (const line of tooltip.markdown.split("\n")) {
    if (line.trim() === "") continue;
    if (/^---+$/.test(line.trim())) {
      rows.push(<hr key={nextKey()} className="my-1 border-border/60" />);
      continue;
    }
    let cursor = 0;
    for (const match of line.matchAll(LINK)) {
      const label = match[1] ?? "";
      const before = line.slice(cursor, match.index).trim();
      if (before !== "") {
        const key = nextKey();
        rows.push(
          <div key={key} className={ROW}>
            {inlineText(before, key)}
          </div>,
        );
      }
      const command = commandLink(match[2] ?? "");
      const key = nextKey();
      rows.push(
        command && isTrusted(tooltip, command.id) ? (
          <button
            key={key}
            type="button"
            className={LINK_ROW}
            title={command.title}
            onClick={() => onCommand(command)}
          >
            {inlineText(label, key)}
          </button>
        ) : (
          <div key={key} className={ROW}>
            {inlineText(label, key)}
          </div>
        ),
      );
      cursor = match.index + match[0].length;
    }
    const tail = line.slice(cursor).trim();
    if (tail !== "") {
      const key = nextKey();
      rows.push(
        <div key={key} className={ROW}>
          {inlineText(tail, key)}
        </div>,
      );
    }
  }
  if (rows.length === 0) return null;
  return <>{rows}</>;
}

const FOREGROUND: Record<string, string> = {
  "statusBarItem.warningForeground": "var(--warning-text)",
  "statusBarItem.errorForeground": "var(--error-text)",
  "statusBarItem.remoteForeground": "var(--info-text)",
  "statusBarItem.prominentForeground": "var(--foreground)",
};

/** A status background is a solid pill, so the bar's own background reads on
 * top of it — the contrast VS Code derives for a theme background. */
const BACKGROUND: Record<string, string> = {
  "statusBarItem.warningBackground": "var(--warning-text)",
  "statusBarItem.errorBackground": "var(--error-text)",
  "statusBarItem.remoteBackground": "var(--info-text)",
  "statusBarItem.prominentBackground": "var(--interactive-hover)",
};

/** A CSS color as written — hex or a functional notation. Anything else is
 * a theme id this kit does not know, and an unknown theme id is dropped. */
const CSS_COLOR =
  /^(#|rgba?\(|hsla?\(|hwb\(|lab\(|lch\(|oklab\(|oklch\(|color\(|var\()/i;

function themeColor(
  value: string | undefined,
  table: Record<string, string>,
): string | undefined {
  if (value === undefined) return undefined;
  return table[value] ?? (CSS_COLOR.test(value) ? value : undefined);
}

/** An entry's own colors: a theme id resolves to the kit's token, a plain CSS
 * color is used as written, and an unknown theme id is dropped. */
export function statusColors(entry: {
  color?: string;
  backgroundColor?: string;
}): { color?: string; backgroundColor?: string } {
  const backgroundColor = themeColor(entry.backgroundColor, BACKGROUND);
  const color =
    themeColor(entry.color, FOREGROUND) ??
    (backgroundColor !== undefined ? "var(--background)" : undefined);
  return { color, backgroundColor };
}
