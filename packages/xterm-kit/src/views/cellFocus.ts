/**
 * cellFocus — the "reveal + focus" landing for a NEWLY INSERTED cell
 * (UIUX.md §2.3: every insert affordance — toolbar, hover zone, empty state —
 * scrolls the fresh cell into view and hands it focus).
 *
 * The per-kind focus target is the cell's primary input:
 *  - agent: the prompt textarea (an empty prompt always shows the input box,
 *    so a just-inserted chat cell is ready to type);
 *  - markdown: the source textarea (NotebookView mounts a just-inserted text
 *    cell with `autoEdit`, so the editor is up in the same commit);
 *  - xterm: xterm's hidden keyboard-sink textarea — focusing it IS
 *    `term.focus()`, without the view reaching into the terminal instance.
 *
 * Pure DOM helpers (like cellDnd and the Mention model) so targeting stays unit-testable
 * without React. Focus uses `preventScroll` and the reveal goes through
 * scrollIntoView with a reduced-motion gate (§6/§7.7): ONE controlled scroll
 * (`nearest` — a cell inserted at a visible zone must not jump the document),
 * never the browser's default focus jump.
 */
import type { CellKind } from "../models/NotebookModel";

/** The primary input inside each kind's cell-card section. */
const FOCUS_SELECTOR: Record<CellKind, string> = {
  agent: "textarea",
  markdown: "textarea",
  xterm: ".xterm-helper-textarea",
};

/**
 * Cell-card lookup by id. Run-output blocks carry the SAME `data-cell-id` as
 * their chat cell (§2.4), so they must be excluded — the prompt card is the
 * reveal target, never its output block.
 */
export function cellSectionSelector(cellId: string): string {
  return `section[data-cell-id="${CSS.escape(cellId)}"]:not([data-output-block])`;
}

/** §7.7: motion gates behind prefers-reduced-motion (reveals stay instant). */
export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Land on a just-inserted cell: focus its primary input (without the browser's
 * own focus scroll), then scroll the card into view only as far as needed.
 */
export function revealNewCell(section: HTMLElement, kind: CellKind): void {
  section
    .querySelector<HTMLElement>(FOCUS_SELECTOR[kind])
    ?.focus({ preventScroll: true });
  if (typeof section.scrollIntoView === "function") {
    section.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
      block: "nearest",
    });
  }
}
