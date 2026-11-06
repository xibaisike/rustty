/**
 * InteractionCards (notebook redesign round) — the in-cell blocking cards.
 *
 * A running agent can pause on the user: a PERMISSION request (a tool wants
 * approval) or a QUESTION (the agent needs an answer). Both render inline in
 * the cell's output flow — never as modals — and the run blocks until the
 * user decides. Deciding writes the resolution into the run's blocks (the
 * finalized document records it as a record line, see markdown.tsx) and the
 * controller forwards it to the engine (postRunMessage seam).
 *
 * Only PENDING blocks render as cards (isPendingInteraction); the attention
 * badge (AttentionBadge) covers the off-screen case.
 */
import { Button, Icon, Input } from "@ttyx/ui-kit";
import * as React from "react";

import type { PermissionDecision } from "../contract/index";
import { useNotebook } from "../controllers/NotebookProvider";
import type { PermissionBlock, QuestionBlock } from "../models/outputTree";

/** Compact display form of a guarded call's input (path/command/…). */
function summarizeInput(input: unknown): string | undefined {
  if (input === undefined) return undefined;
  if (typeof input === "string") return input;
  try {
    const text = JSON.stringify(input);
    return text.length > 120 ? `${text.slice(0, 119)}…` : text;
  } catch {
    return undefined;
  }
}

export interface ApprovalCardProps {
  cellId: string;
  block: PermissionBlock;
}

/** Tool-permission request: the one warm object on the page while pending. */
export function ApprovalCard({ cellId, block }: ApprovalCardProps) {
  const { resolvePermission } = useNotebook();
  const [busy, setBusy] = React.useState(false);
  const input = summarizeInput(block.input);

  const decide = (decision: PermissionDecision): void => {
    setBusy(true);
    // The model update lands first; a forward failure leaves the local
    // decision recorded (the engine-side endpoint is a follow-up slice).
    void resolvePermission(cellId, block.requestId, decision).finally(() => setBusy(false));
  };

  return (
    <div
      className="xk-interaction xk-approval p-[12px_14px] flex flex-col gap-2 rounded-[var(--xk-radius)]"
      role="group"
      aria-label={`Permission request: ${block.tool}`}
      data-pending-interaction="true"
      data-cell-id={cellId}
    >
      <div className="flex items-baseline gap-2">
        <Icon name="error-warning" className="w-[15px] h-[15px] flex-none self-center text-[var(--xk-warn)]" />
        {/* UIUX.md §5.3: the TITLE is the tool name, set in mono. */}
        <code className="font-(family-name:--xk-font-mono) text-(length:--xk-text-meta) font-[650] text-[var(--xk-text)]">{block.tool}</code>
        <span className="text-(length:--xk-text-micro) uppercase tracking-[0.05em] text-[var(--xk-warn-text)]">permission</span>
      </div>
      <p className="m-0 text-(length:--xk-text-meta) leading-[1.5]">
        {block.reason ?? `The agent wants to run ${block.tool}. The run pauses until you decide.`}
      </p>
      {input !== undefined ? <code className="font-(family-name:--xk-font-mono) text-(length:--xk-text-code) px-[9px] py-1.5 rounded-[var(--xk-radius-sm)] bg-[var(--xk-tile)] break-words">{input}</code> : null}
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" disabled={busy} autoFocus onClick={() => decide("allow-once")}>
          Allow once
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => decide("allow-always")}>
          Always allow
        </Button>
        <Button type="button" size="sm" variant="ghost" className="xk-deny" disabled={busy} onClick={() => decide("deny")}>
          Deny
        </Button>
      </div>
    </div>
  );
}

export interface QuestionCardProps {
  cellId: string;
  block: QuestionBlock;
}

/** A blocking agent question: option chips when offered, free text always. */
export function QuestionCard({ cellId, block }: QuestionCardProps) {
  const { answerQuestion } = useNotebook();
  const [busy, setBusy] = React.useState(false);
  const [free, setFree] = React.useState("");

  const answer = (text: string): void => {
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    setBusy(true);
    void answerQuestion(cellId, block.questionId, trimmed).finally(() => setBusy(false));
  };

  return (
    <div
      className="xk-interaction xk-question p-[12px_14px] flex flex-col gap-2 rounded-[var(--xk-radius)]"
      role="group"
      aria-label="The agent asks a question"
      data-pending-interaction="true"
      data-cell-id={cellId}
    >
      <div className="flex items-center gap-2">
        <Icon name="chat-3" className="w-[15px] h-[15px] flex-none text-[var(--xk-accent)]" />
        <span className="text-(length:--xk-text-micro) font-[650] uppercase tracking-[0.05em] text-[var(--xk-accent-text)]">question</span>
      </div>
      <p className="m-0 text-(length:--xk-text-meta) leading-[1.5]">{block.text}</p>
      {block.options !== undefined && block.options.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested answers">
          {block.options.map((option, index) => (
            <button
              key={option}
              type="button"
              className="xk-question-option min-h-6 px-[11px] py-[5px] border border-[var(--xk-accent-border)] rounded-full bg-[var(--xk-card)] text-[var(--xk-accent-text)] text-(length:--xk-text-meta) cursor-pointer"
              disabled={busy}
              autoFocus={index === 0} /* §7.3: focus the card's first action */
              onClick={() => answer(option)}
            >
              {option}
            </button>
          ))}
        </div>
      ) : null}
      <form
        className="flex gap-2 items-center"
        onSubmit={(event) => {
          event.preventDefault();
          answer(free);
        }}
      >
        <Input
          aria-label="your answer"
          className="flex-1"
          placeholder="Type an answer…"
          value={free}
          disabled={busy}
          onChange={(event) => setFree(event.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" disabled={busy || free.trim().length === 0}>
          Answer
        </Button>
      </form>
    </div>
  );
}
