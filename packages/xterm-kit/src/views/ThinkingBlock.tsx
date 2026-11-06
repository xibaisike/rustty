/**
 * ThinkingBlock — collapsible agent reasoning block, styled after the pi-web
 * MessageView thinking card.
 *
 * A compact mono card: the lightbulb mark identifies it as a Think block
 * (top-left, --primary-base border); COLLAPSED, the trigger also shows a
 * one-line preview of the reasoning (first meaningful line, ellipsized);
 * EXPANDED, the preview hides and the full muted text renders below. The
 * disclosure chevron sits at the right edge. Thinking blocks nest inside the
 * streaming markdown output (intercepted from `> **[thinking]**` blockquotes)
 * and in finalized markdown cells the same way.
 */

import { RiLightbulbLine } from "@remixicon/react";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Icon,
} from "@ttyx/ui-kit";

export interface ThinkingBlockProps {
  text: string;
  defaultOpen?: boolean;
}

/** First meaningful line, markdown marks stripped — the collapsed glimpse. */
function thinkingPreview(text: string): string {
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length === 0) continue;
    const stripped = trimmed.replace(/[*_`>#]/g, "").trim();
    return stripped.length > 0 ? stripped : trimmed;
  }
  return "…";
}

export function ThinkingBlock({
  text,
  defaultOpen = false,
}: ThinkingBlockProps) {
  return (
    <section className="xk-thinking my-[0.5em] overflow-hidden bg-[var(--xk-tile-subtle)] border rounded-[var(--xk-radius-md)] font-(family-name:--xk-font-mono)">
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger className="xk-thinking-trigger flex items-center gap-1.5 w-full px-2.5 py-1.5 cursor-pointer">
          <RiLightbulbLine
            className="xk-thinking-icon w-[13px] h-[13px] text-[var(--xk-text-muted)] shrink-0"
            aria-hidden
          />
          <span className="xk-thinking-preview text-(length:--xk-text-micro) text-[var(--xk-text-muted)] min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-left">
            {thinkingPreview(text)}
          </span>
          <Icon
            name="arrow-right-s"
            className="xk-thinking-chevron w-[13px] h-[13px] text-[var(--xk-text-muted)] shrink-0"
            aria-hidden
          />
        </CollapsibleTrigger>
        <CollapsibleContent>
          <div className="xk-thinking-body text-(length:--xk-text-meta) italic leading-[1.55] text-[var(--xk-text-muted)] whitespace-pre-wrap break-words">
            {text}
          </div>
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
