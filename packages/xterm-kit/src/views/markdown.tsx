/**
 * Markdown rendering seam (change add-agent-notebook-mvp, task 5.1).
 *
 * DECISION (design Open Question "Markdown renderer selection"): `marked` —
 * a small, zero-dependency, battle-tested LEXER. We map its token stream to
 * our OWN React components instead of using an all-in-one renderer, exactly
 * the house preference in the design risk note, because:
 *  - tool-call quote blocks must render as collapsible ToolCallBlocks with
 *    stable `h-tool-<callId>` anchors (an all-in-one would need fragile
 *    rehype/remark plugin surgery),
 *  - headings need deterministic dedup'd slug ids for the outline (5.3),
 *  - streaming re-parse cost must stay minimal: `lexer()` is synchronous and
 *    memoized per markdown string (the model already coalesces per frame —
 *    together that is the "throttled markdown re-render" of design D8),
 *  - no HTML injection: html tokens render as inert text, link/image URLs
 *    are scheme-allowlisted.
 * The seam is this module + MarkdownCell: swapping the parse library later
 * touches nothing else.
 */
import { lexer, type Token, type Tokens } from "marked";
import * as React from "react";

import { RAW_QUOTE_MARKER, THINKING_QUOTE_MARKER, slugify } from "../models/outputTree";
import { ThinkingBlock } from "./ThinkingBlock";
import { parseToolQuote, ToolCallBlock } from "./ToolCallBlock";

/**
 * Resolved interaction record lines (outputTree serializes a question's
 * answer / a permission's decision as a quote pair):
 *   > [question: text] id=<id>        > [permission: tool] id=<id>
 *   > answer: ...                     > decision: allow-once
 * They render as compact record rows — the decision, visible where it was
 * made — never as interactive cards (cards are for PENDING blocks only).
 */
const QUESTION_QUOTE_MARKER = /^\[question: (.+)\] id=(\S+)$/;
const PERMISSION_QUOTE_MARKER = /^\[permission: (.+)\] id=(\S+)$/;

function parseRecordQuote(lines: string[]): { kind: "question" | "permission"; title: string; state: string; input?: string } | null {
  const first = lines[0] ?? "";
  const question = QUESTION_QUOTE_MARKER.exec(first);
  const permission = question === null ? PERMISSION_QUOTE_MARKER.exec(first) : null;
  if (question === null && permission === null) return null;
  const kind = question !== null ? "question" : "permission";
  const title = (question ?? permission)![1]!;
  const stateLine = lines[1] ?? "";
  const state = stateLine.replace(/^(answer|decision|awaiting answer|awaiting decision):?\s*/, "");
  const inputLine = lines.find((line) => line.startsWith("input: "));
  const record = { kind, title, state } as { kind: "question" | "permission"; title: string; state: string; input?: string };
  if (inputLine !== undefined) record.input = inputLine.slice("input: ".length);
  return record;
}

/** Strip the `> ` quote prefix from a blockquote token's raw text. */
function unquote(raw: string): string[] {
  const lines = raw.replace(/\n+$/, "").split("\n").map((line) => line.replace(/^> ?/, ""));
  return lines;
}

/**
 * Detect thinking blockquotes from the serializer's `> **[thinking]**` format.
 * Returns the thinking text (joined remaining lines) or null.
 */
function parseThinkingQuote(lines: string[]): string | null {
  if (!THINKING_QUOTE_MARKER.test(lines[0] ?? "")) return null;
  return lines.slice(1).join("\n");
}

const SAFE_URL = /^(?:https?:|mailto:|#|\/|\.\/|\.\.\/)/i;

function safeHref(href: string): string | undefined {
  return SAFE_URL.test(href.trim()) ? href : undefined;
}

type InlineToken = Tokens.Text | Tokens.Codespan | Tokens.Strong | Tokens.Em | Tokens.Del | Tokens.Link | Tokens.Br | Tokens.Escape | Tokens.Image | Tokens.HTML;

function renderInlineTokens(tokens: Token[] | undefined, ids: Map<string, number>, keyBase: string): React.ReactNode[] {
  if (!tokens) return [];
  return tokens.map((token, index) => renderInline(token as InlineToken, ids, `${keyBase}-i${index}`));
}

function renderInline(token: InlineToken, ids: Map<string, number>, key: string): React.ReactNode {
  switch (token.type) {
    case "text": {
      const textToken = token as Tokens.Text;
      if (textToken.tokens && textToken.tokens.length > 0) {
        return <React.Fragment key={key}>{renderInlineTokens(textToken.tokens, ids, key)}</React.Fragment>;
      }
      return <React.Fragment key={key}>{textToken.raw ?? textToken.text}</React.Fragment>;
    }
    case "codespan":
      return <code key={key} className="xk-inline-code">{(token as Tokens.Codespan).text}</code>;
    case "strong":
      return <strong key={key}>{renderInlineTokens((token as Tokens.Strong).tokens, ids, key)}</strong>;
    case "em":
      return <em key={key}>{renderInlineTokens((token as Tokens.Em).tokens, ids, key)}</em>;
    case "del":
      return <del key={key}>{renderInlineTokens((token as Tokens.Del).tokens, ids, key)}</del>;
    case "link": {
      const link = token as Tokens.Link;
      const href = safeHref(link.href);
      const label = renderInlineTokens(link.tokens, ids, key);
      if (href === undefined) return <React.Fragment key={key}>{label}</React.Fragment>; // inert text for unsafe schemes
      return (
        <a key={key} href={href} title={link.title ?? undefined} target="_blank" rel="noreferrer">
          {label}
        </a>
      );
    }
    case "image": {
      const image = token as Tokens.Image;
      const src = safeHref(image.href);
      if (src === undefined) return <React.Fragment key={key}>{image.text}</React.Fragment>;
      return <img key={key} src={src} alt={image.text} title={image.title ?? undefined} />;
    }
    case "br":
      return <br key={key} />;
    case "escape":
      return <React.Fragment key={key}>{(token as Tokens.Escape).text}</React.Fragment>;
    case "html":
      // Inert: inline html renders as its source text, never as markup.
      return <React.Fragment key={key}>{(token as Tokens.HTML).text}</React.Fragment>;
    default:
      return null;
  }
}

/** Deduplicated slug ids (outline anchors must be stable AND unique). */
function uniqueId(base: string, ids: Map<string, number>): string {
  const seen = ids.get(base) ?? 0;
  ids.set(base, seen + 1);
  return seen === 0 ? base : `${base}-${seen}`;
}

function renderBlock(token: Token, ids: Map<string, number>, key: string): React.ReactNode {
  switch (token.type) {
    case "heading": {
      const heading = token as Tokens.Heading;
      const depth = Math.min(Math.max(heading.depth, 1), 6) as 1 | 2 | 3 | 4 | 5 | 6;
      const Tag = `h${depth}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      return (
        <Tag key={key} id={uniqueId(slugify(heading.text), ids)}>
          {renderInlineTokens(heading.tokens, ids, key)}
        </Tag>
      );
    }
    case "paragraph":
      return <p key={key}>{renderInlineTokens((token as Tokens.Paragraph).tokens, ids, key)}</p>;
    case "blockquote": {
      const quote = token as Tokens.Blockquote;
      const lines = unquote(quote.raw);
      const thinkingText = parseThinkingQuote(lines);
      if (thinkingText !== null) return <ThinkingBlock key={key} text={thinkingText} />;
      const toolProps = parseToolQuote(lines);
      if (toolProps) return <ToolCallBlock key={key} {...toolProps} />;
      const recordProps = parseRecordQuote(lines);
      if (recordProps) {
        return (
          <div key={key} className="xk-record flex items-baseline flex-wrap gap-x-2.5 gap-y-1.5 my-[0.5em] px-2.5 py-1.5 bg-[var(--xk-tile-subtle)] border border-[var(--xk-border)] rounded-[var(--xk-radius-md)] text-(length:--xk-text-meta)" data-record-kind={recordProps.kind}>
            <span className="min-w-0 break-words">
              {recordProps.kind === "question" ? "question" : "permission"}: {recordProps.title}
            </span>
            <span className="xk-record-state ml-auto flex-none font-(family-name:--xk-font-mono) text-(length:--xk-text-micro) px-[7px] py-0.5 rounded-full bg-[var(--xk-tile)] text-[var(--xk-text-muted)]">{recordProps.state}</span>
            {recordProps.input !== undefined ? <code className="basis-full font-(family-name:--xk-font-mono) text-(length:--xk-text-code) text-[var(--xk-text-muted)] break-words">{recordProps.input}</code> : null}
          </div>
        );
      }
      const rawMatch = RAW_QUOTE_MARKER.exec(lines[0] ?? "");
      if (rawMatch) {
        return (
          <blockquote key={key} data-raw-fallback={rawMatch[1]}>
            <strong>[raw: {rawMatch[1]}]</strong>
            <pre>{lines.slice(1).join("\n")}</pre>
          </blockquote>
        );
      }
      return <blockquote key={key}>{quote.tokens.map((child, index) => renderBlock(child, ids, `${key}-q${index}`))}</blockquote>;
    }
    case "code": {
      const code = token as Tokens.Code;
      const lang = code.lang ?? undefined;
      return (
        <CodeBlockCard key={key} lang={lang} text={code.text} />
      );
    }
    case "list": {
      const list = token as Tokens.List;
      const items = list.items.map((item, index) => (
        <li key={`${key}-li${index}`}>
          {item.tokens.map((child, childIndex) => renderBlock(child, ids, `${key}-li${index}-b${childIndex}`))}
        </li>
      ));
      return list.ordered ? (
        <ol key={key} start={typeof list.start === "number" ? list.start : undefined}>
          {items}
        </ol>
      ) : (
        <ul key={key}>{items}</ul>
      );
    }
    case "hr":
      return <hr key={key} />;
    case "space":
      return null;
    case "table": {
      const table = token as Tokens.Table;
      return (
        <div key={key} className="xk-table-wrap">
          <table>
            <thead>
              <tr>
                {table.header.map((cell, index) => (
                  <th key={`${key}-th${index}`} style={{ textAlign: cell.align ?? undefined }}>
                    {renderInlineTokens(cell.tokens, ids, `${key}-th${index}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((row, rowIndex) => (
                <tr key={`${key}-tr${rowIndex}`}>
                  {row.map((cell, cellIndex) => (
                    <td key={`${key}-td${rowIndex}-${cellIndex}`} style={{ textAlign: cell.align ?? undefined }}>
                      {renderInlineTokens(cell.tokens, ids, `${key}-td${rowIndex}-${cellIndex}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "html": {
      // Block html is rendered inert as source text — no injection seam.
      const html = token as Tokens.HTML;
      return <pre key={key} data-inert-html="true">{html.text}</pre>;
    }
    case "text": {
      // Loose text at block level (e.g. inside list items): render inline.
      const text = token as Tokens.Text;
      if (text.tokens && text.tokens.length > 0) {
        return <p key={key}>{renderInlineTokens(text.tokens, ids, key)}</p>;
      }
      return <p key={key}>{text.text}</p>;
    }
    default:
      return null;
  }
}

/** Code-block card matching the chat-block reference design: a language header
 *  with a Copy button, then the preformatted code body. */
function CodeBlockCard({ lang, text }: { lang?: string; text: string }) {
  const [copied, setCopied] = React.useState(false);
  const copy = () => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  };
  return (
    <div className="xk-code-block">
      <div className="xk-code-block-header">
        <span className="xk-code-block-lang">{lang ?? "text"}</span>
        <div className="xk-code-block-actions">
          <button
            type="button"
            onClick={copy}
            className="xk-code-block-copy"
            aria-label="Copy code"
          >
            {copied ? "Copied" : "Copy"}
          </button>
        </div>
      </div>
      <pre>
        <code className={lang ? `language-${lang}` : undefined}>{text}</code>
      </pre>
    </div>
  );
}

export interface MarkdownContentProps {
  markdown: string;
}

/**
 * Renders markdown through our own component mapping. Re-lexes ONLY when the
 * markdown string changes (useMemo) — with the model's per-frame coalescing
 * this is the design-D8 throttled re-render: no heavy work on intermediate
 * frames.
 */
export function MarkdownContent({ markdown }: MarkdownContentProps): React.JSX.Element {
  const tokens = React.useMemo(() => lexer(markdown), [markdown]);
  const ids = React.useMemo(() => new Map<string, number>(), [tokens]);
  return <div className="xk-markdown">{tokens.map((token, index) => renderBlock(token, ids, `b${index}`))}</div>;
}
