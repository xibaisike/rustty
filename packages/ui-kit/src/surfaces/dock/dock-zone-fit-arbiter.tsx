// derived from: ttyx/packages/app/src/dock/components/zone/ZoneFitArbiter.tsx @ 15aff70
// Adaptations: the zone-store reads and DOM row queries leave as controlled
// props — widths arrive through a `measure` seam re-read at decision time,
// and effects leave as callbacks (design D1 of extract-dock-layout-into-ui-kit).
// provenance: extract-dock-layout-into-ui-kit (openspec)
import { useEffect, useRef } from "react";
import { DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH, planDockZoneFit } from "./dock-zone-fit";
import type { DockZoneFitSnapshot } from "./types";

/**
 * Keeps the work area usable when a side zone opens in a narrow window (port
 * of the app's `ZoneFitArbiter`): the caller's navigation column folds
 * first, then the zone on the other side closes (`planDockZoneFit`). Both
 * come back when the room returns — the column only if the user has not
 * toggled it since, and a displaced zone when the zone that took its room
 * closes or the window widens back. Renders nothing, so a decision
 * re-renders nothing either.
 *
 * Controlled: every fact arrives as a prop or through `measure` (read fresh
 * at decision time, fresher than a render-captured snapshot), and every
 * effect leaves through a callback. The arbiter owns only its memory of what
 * it did.
 */

type Side = "left" | "right";
const SIDES: readonly Side[] = ["left", "right"];

export interface DockZoneFitArbiterProps {
  leftOpen: boolean;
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
  /** Closes a side zone (the displaced one, making room). */
  onCloseZone: (side: Side) => void;
  /** Toggles a side zone back in (the restore). */
  onToggleZone: (side: Side) => void;
}

export function DockZoneFitArbiter({
  leftOpen,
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
  const sessionsFoldedByRef = useRef<Side | null>(null);
  const displacedRef = useRef<{ side: Side; by: Side } | null>(null);
  /** The side zone that opened most recently: the one that gives way. */
  const laterOpenedRef = useRef<Side | null>(null);
  const selfSessionsFoldRef = useRef(false);
  const prevRef = useRef<{
    left: boolean;
    right: boolean;
    sessionsOpen: boolean;
  } | null>(null);
  const lastRowWidthRef = useRef<number | null>(null);

  const latestRef = useRef({ sessionsOpen, sessionsWidth });
  latestRef.current = { sessionsOpen, sessionsWidth };

  const foldSessions = (): void => {
    selfSessionsFoldRef.current = true;
    onFoldSessions();
  };

  const makeRoom = (opening: Side): void => {
    const { sessionsOpen: open, sessionsWidth: barWidth } = latestRef.current;
    const snapshot = measure();
    if (snapshot === null) return;
    const plan = planDockZoneFit({
      rowWidth: snapshot.rowWidth,
      leftWidth: snapshot.leftWidth,
      rightWidth: snapshot.rightWidth,
      sessionsWidth: open ? barWidth : null,
      opening,
    });
    if (plan.collapseSessions && open) {
      sessionsFoldedByRef.current = opening;
      foldSessions();
    }
    if (plan.displace) {
      displacedRef.current = { side: plan.displace, by: opening };
      onCloseZone(plan.displace);
    }
  };

  const giveBack = (closedSide: Side): void => {
    const displaced = displacedRef.current;
    // The zone this arbiter closed to make room: the room stays taken, now
    // by the zone that displaced it.
    if (displaced?.side === closedSide) {
      if (sessionsFoldedByRef.current === closedSide) {
        sessionsFoldedByRef.current = displaced.by;
      }
      return;
    }
    const restore = displaced?.by === closedSide ? displaced : null;
    if (restore) displacedRef.current = null;
    if (sessionsFoldedByRef.current === closedSide) {
      // A zone coming back takes the room over: the navigation column stays
      // folded for it. Unfolding first would let it measure a row the column
      // has not given back yet.
      if (restore) {
        sessionsFoldedByRef.current = restore.side;
      } else {
        sessionsFoldedByRef.current = null;
        onUnfoldSessions();
      }
    }
    if (restore) onToggleZone(restore.side);
  };

  // ── Zone and sessions transitions ────────────────────────────────────────────
  useEffect(() => {
    const shown = { left: leftOpen, right: rightOpen };
    const before = prevRef.current;
    prevRef.current = { ...shown, sessionsOpen };
    if (before === null) return;

    // The user's own sessions toggle is theirs to keep.
    if (before.sessionsOpen !== sessionsOpen) {
      if (selfSessionsFoldRef.current) {
        selfSessionsFoldRef.current = false;
      } else {
        sessionsFoldedByRef.current = null;
      }
    }

    const opened = SIDES.filter((side) => shown[side] && !before[side]);
    const closed = SIDES.filter((side) => !shown[side] && before[side]);
    if (opened.length > 0) {
      laterOpenedRef.current = opened[opened.length - 1] as Side;
    }

    // A surface moved from one side to the other closes one and opens the
    // other in this one diff. The room the closing side held goes to the
    // opening one: the navigation column stays folded, and nothing it had
    // displaced comes back into the side the surface now takes.
    for (const side of closed) {
      const opposite: Side = side === "left" ? "right" : "left";
      if (!opened.includes(opposite)) continue;
      if (sessionsFoldedByRef.current === side) {
        sessionsFoldedByRef.current = opposite;
      }
      if (displacedRef.current?.by === side) displacedRef.current = null;
    }
    // A reopen of the displaced zone — the user's own or this arbiter's
    // restore — clears the record: it is back.
    for (const side of opened) {
      if (displacedRef.current?.side === side) displacedRef.current = null;
    }

    // Closes first, so a give-back never lands after a fold it would undo.
    for (const side of closed) giveBack(side as Side);
    for (const side of opened) makeRoom(side as Side);
    // The callbacks are the caller's stable seams; the effect keys on the
    // facts it diffs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [leftOpen, rightOpen, sessionsOpen]);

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

    const { leftWidth, rightWidth } = snapshot;

    if (rowWidth < previous) {
      // Narrowing: fold the navigation column when that is enough, then close
      // the later-opened side zone when it is not (the opposite zone gives
      // way).
      let opening: Side | null = null;
      if (snapshot.leftOpen && snapshot.rightOpen) {
        // Keep the side that opened earlier.
        const later = laterOpenedRef.current;
        opening = later === "left" ? "right" : "left";
      } else if (snapshot.leftOpen || snapshot.rightOpen) {
        opening = snapshot.leftOpen ? "left" : "right";
      }
      if (opening === null) return;
      const plan = planDockZoneFit({
        rowWidth,
        leftWidth,
        rightWidth,
        sessionsWidth: open ? barWidth : null,
        opening,
      });
      if (plan.collapseSessions && open) {
        sessionsFoldedByRef.current = opening;
        foldSessions();
      }
      if (plan.displace) {
        const later = laterOpenedRef.current;
        const side: Side = later ?? plan.displace;
        displacedRef.current = { side, by: opening };
        onCloseZone(side);
      }
      return;
    }

    // Widening: each piece comes back as room returns, in the order it gave
    // way — the navigation column first, then a displaced zone.
    if (sessionsFoldedByRef.current !== null && !open) {
      // The navigation column lives beside the row: reopening it takes its
      // own width back out of the row, so the room must fit the column and
      // still leave the work area its minimum.
      if (
        rowWidth - barWidth - leftWidth - rightWidth >=
        DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH
      ) {
        sessionsFoldedByRef.current = null;
        onUnfoldSessions();
      }
    }
    const displaced = displacedRef.current;
    if (displaced) {
      const width =
        displaced.side === "left"
          ? snapshot.leftRememberedWidth
          : snapshot.rightRememberedWidth;
      if (rowWidth - leftWidth - rightWidth - width >= DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH) {
        displacedRef.current = null;
        onToggleZone(displaced.side);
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
