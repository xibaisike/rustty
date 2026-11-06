/**
 * AttentionBadge (UIUX.md §5.4 attention badge, §6 motion, §7.5 live regions).
 *
 * Runs can block on the user (a question or a permission request renders as an
 * in-cell card, §5.3). When every blocked cell is on screen the badge stays
 * hidden — the cards speak for themselves. When a blocked cell scrolls OUT of
 * view, this single floating pill appears bottom-right and clicking it
 * smooth-scrolls the first waiting cell to centre.
 *
 * Motion: appear/disappear on OPACITY only — no translate, no bounce, no hover
 * lift (§6). The CSS transition is gated behind prefers-reduced-motion.
 *
 * Announcements: a visually-hidden polite live region carries state
 * TRANSITIONS (waiting on you / started / finished / failed), one message per
 * transition. Streaming bytes never reach it, so a screen reader is not
 * flooded per chunk (§7.5).
 *
 * This stays the product's single floating element: the live region is
 * visually hidden, and no second badge/notification centre may exist (§5.4).
 */
import { Icon } from "@ttyx/ui-kit";
import * as React from "react";

import { useNotebook } from "../controllers/NotebookProvider";
import { hasPendingInteraction, type RunPhase } from "../models/outputTree";

interface WaitingCell {
  cellId: string;
  /** Number of pending question+permission blocks in its latest run. */
  count: number;
}

/** Exit fade length — >= the CSS opacity transition, still ≲200ms (§6). */
const BADGE_FADE_MS = 180;

function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** One factual sentence for a run that just reached a terminal state. */
function terminalAnnouncement(phase: RunPhase | undefined): string {
  switch (phase) {
    case "completed":
      return "Run finished";
    case "failed":
      return "Run failed";
    case "cancelled":
      return "Run cancelled";
    case "interrupted":
      return "Run interrupted";
    default:
      return "Run no longer waiting";
  }
}

export function AttentionBadge() {
  const { cells, runs, latestRunByCell } = useNotebook();
  const [offscreen, setOffscreen] = React.useState<ReadonlySet<string>>(
    new Set(),
  );
  const [announcement, setAnnouncement] = React.useState("");

  const waiting: WaitingCell[] = [];
  for (const [cellId, runId] of Object.entries(latestRunByCell)) {
    const run = runs[runId];
    if (!run || run.replay === true || run.phase !== "streaming") continue;
    if (cells[cellId]?.kind !== "agent") continue;
    if (!hasPendingInteraction(run.blocks)) continue;
    const pending = run.blocks.filter(
      (b) =>
        (b.kind === "question" && b.answer === undefined) ||
        (b.kind === "permission" && b.decision === undefined),
    ).length;
    if (pending > 0) waiting.push({ cellId, count: pending });
  }

  // Track which waiting cells are off-screen. It observes the PENDING CARD
  // itself (not just the cell section): a prompt card can be visible while the
  // blocking card below the fold is not, and that is exactly when the cue is
  // needed. A waiting cell with no rendered pending card (collapsed block /
  // pinned older tab) counts as off-screen. Re-subscribes when the waiting set
  // OR its pending-card count changes.
  const waitingKey = waiting.map((w) => `${w.cellId}:${w.count}`).join(",");
  React.useEffect(() => {
    // The key encodes the waiting SET; its identity is the only re-subscribe
    // trigger (the array is rebuilt every render).
    const waitingCellIds = waitingKey === "" ? [] : waitingKey.split(",").map((item) => item.split(":")[0]!);
    if (waitingCellIds.length === 0) {
      setOffscreen(new Set());
      return undefined;
    }
    if (typeof IntersectionObserver !== "function") {
      // jsdom and older engines: treat waiting cells as visible (no badge)
      // rather than nagging with a badge that can't know better.
      setOffscreen(new Set());
      return undefined;
    }
    const observer = new IntersectionObserver((entries) => {
      setOffscreen((current) => {
        const next = new Set(current);
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.cellId;
          if (id === undefined) continue;
          if (entry.isIntersecting) next.delete(id);
          else next.add(id);
        }
        return next;
      });
    });
    for (const cellId of waitingCellIds) {
      const cards = document.querySelectorAll<HTMLElement>(
        `[data-pending-interaction][data-cell-id="${CSS.escape(cellId)}"]`,
      );
      if (cards.length === 0) {
        // Nothing on screen can show the pending decision: cue the badge.
        setOffscreen((current) => {
          if (current.has(cellId)) return current;
          const next = new Set(current);
          next.add(cellId);
          return next;
        });
        continue;
      }
      for (const card of Array.from(cards)) observer.observe(card);
    }
    return () => observer.disconnect();
  }, [waitingKey]);

  // ---- polite state-transition announcements (§7.5) ---------------------
  // Compares the previous snapshot's waiting set + run phases with the
  // current one; only transitions produce a message, and only one per commit.
  const previousRef = React.useRef<{
    waitingCellIds: ReadonlySet<string>;
    phases: ReadonlyMap<string, RunPhase>;
  } | null>(null);
  React.useEffect(() => {
    const waitingCellIds = new Set(
      waitingKey === "" ? [] : waitingKey.split(","),
    );
    const phases = new Map<string, RunPhase>();
    for (const [runId, run] of Object.entries(runs)) {
      if (run.replay === true) continue;
      phases.set(runId, run.phase);
    }
    const previous = previousRef.current;
    previousRef.current = { waitingCellIds, phases };
    if (previous === null) return; // first render: no transition to announce

    let message = "";
    const added = [...waitingCellIds].filter(
      (cellId) => !previous.waitingCellIds.has(cellId),
    );
    if (added.length === 1) message = "Run waiting for you";
    else if (added.length > 1) message = `${added.length} runs waiting for you`;
    if (message === "") {
      // A run that was streaming and is now terminal — one sentence per run.
      for (const [runId, phase] of phases) {
        if (
          previous.phases.get(runId) === "streaming" &&
          phase !== "streaming"
        ) {
          message = terminalAnnouncement(phase);
          break;
        }
      }
    }
    if (message === "") {
      // A fresh run tab appeared (Run pressed) — announced once, never per chunk.
      for (const [runId, phase] of phases) {
        if (!previous.phases.has(runId) && phase === "streaming") {
          message = "Run started";
          break;
        }
      }
    }
    if (message !== "") setAnnouncement(message);
  }, [waitingKey, runs]);

  // ---- opacity-only presence (§6): fade in on mount, fade out then unmount.
  const hidden = waiting.filter((w) => offscreen.has(w.cellId));
  const total = hidden.reduce((sum, w) => sum + w.count, 0);
  const active = total > 0;
  const [mounted, setMounted] = React.useState(active);
  const [shownTotal, setShownTotal] = React.useState(total);
  React.useEffect(() => {
    if (active) {
      setMounted(true);
      setShownTotal(total);
      return undefined;
    }
    if (!mounted) return undefined;
    if (prefersReducedMotion()) {
      setMounted(false); // §7.7: reveals stay instant rather than disabled
      return undefined;
    }
    const timer = globalThis.setTimeout(() => setMounted(false), BADGE_FADE_MS);
    return () => globalThis.clearTimeout(timer);
  }, [active, total, mounted]);

  const goTo = (): void => {
    const first = hidden[0];
    if (first === undefined) return;
    const card = document.querySelector(
      `[data-pending-interaction][data-cell-id="${CSS.escape(first.cellId)}"]`,
    );
    const target =
      card ??
      document.querySelector(`[data-output-block][data-cell-id="${CSS.escape(first.cellId)}"]`) ??
      document.querySelector(`[data-cell-id="${CSS.escape(first.cellId)}"]`);
    target?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  return (
    <>
      {/* Always mounted so the transition is announced even while the badge is hidden. */}
      <span className="sr-only" role="status" aria-live="polite">
        {announcement}
      </span>
      {mounted ? (
        <button
          type="button"
          className="xk-attention-badge fixed right-[18px] bottom-[18px] z-[var(--z-overlay,40)] inline-flex items-center gap-[7px] px-3.5 py-2 border border-[var(--xk-warn-border)] rounded-full bg-[var(--xk-warn-bg)] text-[var(--xk-warn-text)] text-(length:--xk-text-meta) font-semibold cursor-pointer shadow-[var(--xk-shadow-raised)]"
          data-leaving={active ? undefined : "true"}
          aria-label="Go to the run waiting for you"
          aria-hidden={active ? undefined : true}
          tabIndex={active ? undefined : -1}
          onClick={goTo}
        >
          <Icon name="error-warning" aria-hidden />
          <span>{shownTotal} waiting for you</span>
        </button>
      ) : null}
    </>
  );
}
