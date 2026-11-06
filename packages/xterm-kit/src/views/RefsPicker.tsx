/**
 * RefsPicker — the footer reference CHIPS of a chat cell (UIUX.md §2.3/§5.10).
 *
 * The chips are a VIEW of the prompt's `@<label>` tokens, not a second source
 * of truth: every ref id on `cell.refs` is rendered with the target cell's
 * CURRENT label, removing a chip removes the ref and the first matching
 * `@<label>` token from the prompt, and the editor prunes a ref whenever an
 * edit deletes its token (see models/Mention.pruneRefs).
 *
 * Nothing is rendered when there are no refs: adding a reference happens by
 * typing `@` in the prompt (the inline menu), so there is no "+ reference"
 * button and no popover here.
 *
 * Availability semantics (documented controller behavior, surfaced here):
 * a ref whose target has no finalized output YET is kept — the chip is dashed
 * ("provisional", §3.3) and says it is skipped until output exists; references
 * to cells you plan to run first are a valid workflow. A ref whose target was
 * deleted renders dashed as `(missing cell)` and is still removable.
 *
 * MVC rules (skill react-mvc-component): no model imports beyond types/helpers,
 * no state duplication — refs come from the snapshot and change only through
 * controller actions.
 */
import { Icon } from "@ttyx/ui-kit";

import { resolveRefOutput } from "../controllers/NotebookController";
import { useNotebook } from "../controllers/NotebookProvider";
import { removeToken, snapshotOf } from "../models/Mention";
import type { CellState } from "../models/NotebookModel";
import { isRunOutputCell } from "../models/NotebookModel";

export interface RefsPickerProps {
  /** The AGENT cell whose refs these chips show. */
  cellId: string;
}

const LABEL_MAX = 48;
/** Shown when the referenced cell no longer exists in the document. */
const MISSING_LABEL = "(missing cell)";

/** First meaningful line of a cell, truncated — the reference display label. */
export function refCandidateLabel(cell: CellState | undefined): string {
  if (!cell) return MISSING_LABEL;
  const text =
    cell.kind === "agent"
      ? cell.prompt
      : cell.kind === "xterm"
        ? cell.title
        : cell.text;
  const line = text
    .split("\n")
    .map((entry: string) => entry.replace(/^#+\s*/, "").trim())
    .find((entry: string) => entry.length > 0);
  const label =
    line ?? (cell.kind === "agent" ? "(empty prompt)" : "(empty cell)");
  return label.length > LABEL_MAX ? `${label.slice(0, LABEL_MAX - 1)}…` : label;
}

export function RefsPicker({ cellId }: RefsPickerProps) {
  const api = useNotebook();
  const cell = api.cells[cellId];
  if (!cell || cell.kind !== "agent") return null;

  // Run-output markdown cells are hidden from the document flow and are never
  // referencable, so they never surface as chips either (§5.10).
  const refs = Array.from(
    new Set(cell.refs.filter((refId) => !isRunOutputCell(api.cells[refId]))),
  );
  if (refs.length === 0) return null;

  const state = snapshotOf(api);

  const remove = (refId: string, label: string | undefined): void => {
    // A deleted target has no current label, so its `@<old label>` token cannot
    // be located in the prompt: only the ref is dropped and the stale token is
    // left as ordinary editable prose.
    if (label !== undefined) {
      const nextPrompt = removeToken(cell.prompt, label);
      if (nextPrompt !== cell.prompt) api.setCellPrompt(cellId, nextPrompt);
    }
    api.setCellRefs(
      cellId,
      cell.refs.filter((id) => id !== refId),
    );
  };

  return (
    <ul
      className="xk-refs-picker xk-refs-chips m-0 p-0 list-none"
      aria-label={`references of ${cellId}`}
      data-cell-id={cellId}
    >
      {refs.map((refId) => {
        const target = api.cells[refId];
        const missing = target === undefined;
        const label = missing ? MISSING_LABEL : refCandidateLabel(target);
        const ready = resolveRefOutput(state, refId) !== undefined;
        const title = missing
          ? "Referenced cell no longer exists — skipped at composition; remove to drop it"
          : ready
            ? `Injects the finalized output of @${label}`
            : `@${label} has no finalized output yet — skipped until it has one`;
        return (
          <li
            key={refId}
            className="xk-refs-chip-row inline-flex items-center"
            data-ref-id={refId}
            data-resolved={ready ? "true" : "false"}
            data-missing={missing ? "true" : undefined}
            title={title}
          >
            <span
              className="xk-refs-chip overflow-hidden text-ellipsis whitespace-nowrap"
              data-resolved={ready ? "true" : "false"}
            >
              @{label}
            </span>
            <button
              type="button"
              className="xk-refs-chip-remove"
              aria-label={`remove reference ${label}`}
              title={`Remove reference ${label}`}
              onClick={() => remove(refId, missing ? undefined : label)}
            >
              <Icon name="close" aria-hidden />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
