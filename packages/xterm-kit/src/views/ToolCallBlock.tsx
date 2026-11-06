/**
 * ToolCallBlock (change add-agent-notebook-mvp, task 5.1) — restyled after
 * the pi-web MessageView tool card.
 *
 * The collapsible rendering of a tool-call quote block (design D7: "tool
 * calls as collapsible quote blocks"). The finalized/streaming markdown
 * carries tools as `> [tool: <name>] call=<id> status=<s>` quotes (see
 * models/outputTree serializer); the markdown renderer intercepts those
 * quotes and mounts this component. The section root carries the outline
 * anchor id `h-tool-<callId>` so navigation works while collapsed.
 *
 * Card anatomy (pi-web pattern — the card carries its state in its chrome):
 *  - the SECTION is status-colored: border + faint wash (pending amber /
 *    running blue / completed green / error red), driven by `data-status`;
 *  - header row, left → right: the colored mono tool name, a one-line
 *    input/result glimpse (ellipsized, flex-1), the status pill (the word
 *    still ships with the color — UIUX.md §5.1), and the disclosure
 *    chevron at the right edge (rotates 90° when open);
 *  - body (expanded only): input and result rows below hairlines.
 */
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Icon,
} from "@ttyx/ui-kit";

import type { ToolCallStatus } from "../contract/index";
import { parseToolQuoteMarker } from "../models/outputTree";

export interface ToolCallBlockProps {
  tool: string;
  callId: string;
  status?: ToolCallStatus;
  /** Raw `input:` line content (single-line JSON from the serializer). */
  input?: string;
  result?: string;
  defaultOpen?: boolean;
}

export function ToolCallBlock({
  tool,
  callId,
  status,
  input,
  result,
  defaultOpen = false,
}: ToolCallBlockProps) {
  const effectiveStatus = status ?? "pending";
  /** Header glimpse: first ~120 chars of input (else result), one line. */
  const rawPreview = input ?? result;
  const preview =
    rawPreview !== undefined
      ? rawPreview.length > 120
        ? `${rawPreview.slice(0, 119)}…`
        : rawPreview
      : undefined;
  return (
    <section
      id={`h-tool-${callId}`}
      data-tool-call={callId}
      data-status={effectiveStatus}
      className="xk-tool-call my-[0.5em] overflow-hidden rounded-[var(--xk-radius-md)]"
    >
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger className="xk-tool-call-trigger flex items-center gap-2 w-full px-2.5 py-1.5 cursor-pointer">
          <span className="xk-tool-call-name font-(family-name:--xk-font-mono) text-(length:--xk-text-meta) font-semibold shrink-0">
            {tool}
          </span>
          {preview !== undefined ? (
            <span
              className="xk-tool-call-preview font-(family-name:--xk-font-mono) text-(length:--xk-text-micro) text-[var(--xk-text-muted)] min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-left"
              aria-hidden="true"
            >
              {preview}
            </span>
          ) : (
            <span className="flex-1" aria-hidden="true" />
          )}
          <span data-tool-status={effectiveStatus}>{effectiveStatus}</span>
          <Icon
            name="arrow-right-s"
            className="xk-tool-chevron w-[13px] h-[13px] text-[var(--xk-text-muted)] shrink-0"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          {input !== undefined ? (
            <div className="xk-tool-call-input px-3 py-1.5 border-t border-[var(--xk-border)] text-(length:--xk-text-meta)">
              <span>input: </span>
              <code>{input}</code>
            </div>
          ) : null}
          {result !== undefined ? (
            <div className="xk-tool-call-result px-3 py-1.5 border-t border-[var(--xk-border)] text-(length:--xk-text-meta)">
              <span>result:</span>
              <pre>{result}</pre>
            </div>
          ) : null}
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}

/**
 * Inverse of the serializer's tool quote: `lines` are the unquoted lines of
 * one blockquote. Returns props when the first line is a `[tool: ...]`
 * marker, null otherwise.
 */
export function parseToolQuote(lines: string[]): ToolCallBlockProps | null {
  const marker = parseToolQuoteMarker(lines[0] ?? "");
  if (!marker) return null;
  const props: ToolCallBlockProps = {
    tool: marker.tool,
    callId: marker.callId,
  };
  if (marker.status !== undefined) props.status = marker.status;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (
      props.input === undefined &&
      props.result === undefined &&
      line.startsWith("input: ")
    ) {
      props.input = line.slice("input: ".length);
      continue;
    }
    if (line === "result:") {
      props.result = lines.slice(index + 1).join("\n");
      break;
    }
  }
  return props;
}
