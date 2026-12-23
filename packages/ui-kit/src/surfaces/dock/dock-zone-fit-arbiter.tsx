// derived from: ttyx/packages/app/src/dock/components/zone/ZoneFitArbiter.tsx @ 15aff70
// Adaptations: the zone-store reads and DOM row queries leave as controlled
// props — widths arrive through a `measure` seam re-read at decision time,
// and effects leave as callbacks (design D1 of extract-dock-layout-into-ui-kit).
// provenance: extract-dock-layout-into-ui-kit (openspec)
import { useEffect, useRef } from "react";
import {
  DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH,
  planDockZoneFit,
} from "./dock-zone-fit";
import type { DockZoneFitSnapshot } from "./types";

/**
 * Keeps the work area usable when the side zone opens in a narrow window (port
 * of the app's `ZoneFitArbiter`): the caller's navigation column folds
 * first, then the side zone closes (`planDockZoneFit`). Both come back when
 * the room returns — the column only if the user has not toggled it since,
 * and the displaced zone when the window widens back. Renders nothing, so a
 * decision re-renders nothing either.
 *
 * Controlled: every fact arrives as a prop or through `measure` (read fresh
 * at decision time, fresher than a render-captured snapshot), and every
 * effect leaves through a callback. The arbiter owns only its memory of what
 * it did.
 */

export interface DockZoneFitArbiterProps {
  rightOpen: boolean;
  sessionsOpen: boolean;
  /** The navigation column's open width: what a fold gives back. */
  sessionsWidth: number;
  /**
   * Fresh widths and the row width, each time a decision needs them; null
   * when the row cannot be measured (no decision).
   */
  measure: () => DockZoneFitSnapshot | null;
  /**
   * Watch the workspace row for width changes while mounted; returns the
   * unsubscribe.
   */
  observeRow: (onResize: () => void) => () => void;
  /** Collapses the navigation column (its width survives for the restore). */
  onFoldSessions: () => void;
  /** Reopens the navigation column at its remembered width. */
  onUnfoldSessions: () => void;
  /** Closes the side zone (displaced to make room). */
  onCloseZone: () => void;
  /** Toggles the side zone back in (the restore). */
  onToggleZone: () => void;
}

export function DockZoneFitArbiter({
  rightOpen,
  sessionsOpen,
  sessionsWidth,
  measure,
  observeRow,
  onFoldSessions,
  onUnfoldSessions,
  onCloseZone,
  onToggleZone,
}: DockZoneFitArbiterProps) {
  // What this arbiter did, so it can undo exactly that. Memory only.
  const sessionsFoldedRef = useRef(false);
  const displacedRef = useRef(false);
  const selfSessionsFoldRef = useRef(false);
  const prevRef = useRef<{ rightOpen: boolean; sessionsOpen: boolean } | null>(
    null,
  );
  const lastRowWidthRef = useRef<number | null>(null);

  const latestRef = useRef({ sessionsOpen, sessionsWidth });
  latestRef.current = { sessionsOpen, sessionsWidth };

  const foldSessions = (): void => {
    selfSessionsFoldRef.current = true;
    onFoldSessions();
  };

  const makeRoom = (): void => {
    const { sessionsOpen: open, sessionsWidth: barWidth } = latestRef.current;
    const snapshot = measure();
    if (snapshot === null) return;
    const plan = planDockZoneFit({
      rowWidth: snapshot.rowWidth,
      rightWidth: snapshot.rightWidth,
      sessionsWidth: open ? barWidth : null,
    });
    if (plan.collapseSessions && open) {
      sessionsFoldedRef.current = true;
      foldSessions();
    }
    if (plan.displace) {
      displacedRef.current = true;
      onCloseZone();
    }
  };

  /** The zone closed: give back what this arbiter took for it. */
  const giveBack = (): void => {
    // The zone this arbiter closed itself: the room it would give back is
    // already free, and both pieces come back as the row widens.
    if (displacedRef.current) return;
    if (sessionsFoldedRef.current) {
      sessionsFoldedRef.current = false;
      onUnfoldSessions();
    }
  };

  // ── Zone and sessions transitions ────────────────────────────────────────────
  useEffect(() => {
    const before = prevRef.current;
    prevRef.current = { rightOpen, sessionsOpen };
    if (before === null) return;

    // The user's own sessions toggle is theirs to keep.
    if (before.sessionsOpen !== sessionsOpen) {
      if (selfSessionsFoldRef.current) {
        selfSessionsFoldRef.current = false;
      } else {
        sessionsFoldedRef.current = false;
      }
    }

    if (rightOpen && !before.rightOpen) {
      // A reopen of the displaced zone — the user's own or this arbiter's
      // restore — clears the record: it is back.
      displacedRef.current = false;
      makeRoom();
    }
    if (!rightOpen && before.rightOpen) giveBack();
    // The callbacks are the caller's stable seams; the effect keys on the
    // facts it diffs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rightOpen, sessionsOpen]);

  // ── Window resize re-plan ─────────────────────────────────────────────────────
  const replanRef = useRef<() => void>(() => {});
  replanRef.current = (): void => {
    const { sessionsOpen: open, sessionsWidth: barWidth } = latestRef.current;
    const snapshot = measure();
    if (snapshot === null) return;
    const rowWidth = snapshot.rowWidth;
    const previous = lastRowWidthRef.current;
    lastRowWidthRef.current = rowWidth;
    if (previous === null || rowWidth === previous) return;

    const { rightWidth } = snapshot;

    if (rowWidth < previous) {
      // Narrowing: fold the navigation column when that is enough, then close
      // the side zone when it is not.
      if (!snapshot.rightOpen) return;
      const plan = planDockZoneFit({
        rowWidth,
        rightWidth,
        sessionsWidth: open ? barWidth : null,
      });
      if (plan.collapseSessions && open) {
        sessionsFoldedRef.current = true;
        foldSessions();
      }
      if (plan.displace) {
        displacedRef.current = true;
        onCloseZone();
      }
      return;
    }

    // Widening: each piece comes back as room returns, in the order it gave
    // way — the navigation column first, then the displaced zone.
    if (sessionsFoldedRef.current && !open) {
      // The navigation column lives beside the row: reopening it takes its
      // own width back out of the row, so the room must fit the column and
      // still leave the work area its minimum.
      if (
        rowWidth - barWidth - rightWidth >=
        DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH
      ) {
        sessionsFoldedRef.current = false;
        onUnfoldSessions();
      }
    }
    if (displacedRef.current) {
      if (
        rowWidth -
          rightWidth -
          snapshot.rightRememberedWidth >=
        DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH
      ) {
        displacedRef.current = false;
        onToggleZone();
      }
    }
  };

  useEffect(() => {
    const unsubscribe = observeRow(() => replanRef.current());
    // The row's width now, so the first resize event after it can be
    // compared against something.
    const snapshot = measure();
    if (snapshot !== null) lastRowWidthRef.current = snapshot.rowWidth;
    return unsubscribe;
    // The seams are the caller's stable callbacks.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return null;
}
