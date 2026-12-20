/**
 * Global chord bus (add-workspace-content-search): the app-level chords that
 * are not shell layout actions — `search.focus` (workspace search view),
 * `palette.open` (command palette), `output.toggle` and `ext-views.toggle`
 * (the extension surfaces in the bottom zone, which have no rail icons) —
 * captured at the window level with the
 * same matcher the shell and terminal use, so a rebind applies everywhere.
 *
 * Capture phase mirrors the shell's keydown listener: a focused xterm or
 * editor must never receive these chords after a match (stopPropagation),
 * and the browser's own handling is cancelled (preventDefault) — notably
 * Ctrl+Shift+P in Firefox. Non-matching keydowns pass through untouched, so
 * editor-local find (Ctrl+F / Cmd+F) is never swallowed.
 *
 * Consumers subscribe per action; the installer is idempotent and lives for
 * the app's lifetime, exactly like the shell's own listener.
 */

import { actionForEvent } from "./matcher";
import type { HotkeyActionId } from "./types";

/** The app-level chords this bus dispatches. */
export const GLOBAL_CHORD_ACTIONS = [
  "search.focus",
  "palette.open",
  "output.toggle",
  "ext-views.toggle",
] as const;

export type GlobalChordAction = (typeof GLOBAL_CHORD_ACTIONS)[number];

type Listener = () => void;

const listeners: Record<GlobalChordAction, Set<Listener>> = {
  "search.focus": new Set(),
  "palette.open": new Set(),
  "output.toggle": new Set(),
  "ext-views.toggle": new Set(),
};

function dispatch(action: GlobalChordAction): void {
  for (const listener of [...listeners[action]]) listener();
}

function handleKeyDown(event: KeyboardEvent): void {
  const action = actionForEvent(
    event,
    GLOBAL_CHORD_ACTIONS as unknown as readonly HotkeyActionId[],
  );
  if (!action) return;
  event.preventDefault();
  event.stopPropagation();
  dispatch(action as GlobalChordAction);
}

let installed = false;

/**
 * Install the window listener once (capture phase). Subsequent calls are
 * no-ops; the listener follows effective chord bindings at press time.
 */
export function installGlobalChords(): void {
  if (installed) return;
  installed = true;
  window.addEventListener("keydown", handleKeyDown, true);
}

/**
 * Subscribe to a global chord; returns the unsubscribe function. The latest
 * subscribed listener order is insertion order.
 */
export function onGlobalChord(
  action: GlobalChordAction,
  listener: Listener,
): () => void {
  listeners[action].add(listener);
  return () => {
    listeners[action].delete(listener);
  };
}

/** Test seam: drop all chord listeners (the window listener stays inert). */
export function __resetGlobalChordsForTests(): void {
  for (const action of GLOBAL_CHORD_ACTIONS) listeners[action].clear();
}
