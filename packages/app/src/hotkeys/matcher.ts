/**
 * Chord matching shared by the shell's capture-phase listener and the
 * terminal's `attachCustomKeyEventHandler` (design D3). Both call the same
 * predicate, so a rebind applies everywhere and a shell action can never
 * swallow the terminal's find chord.
 */

import { getEffectiveChords, isRecording } from "./store";
import { type Chord, chordEquals, type HotkeyActionId } from "./types";

export interface ChordEvent {
  code: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

export function chordOf(event: ChordEvent): Chord {
  return {
    code: event.code,
    meta: event.metaKey,
    ctrl: event.ctrlKey,
    alt: event.altKey,
    shift: event.shiftKey,
  };
}

/** True when `event` presses exactly the chord currently bound to `id`. */
export function matchesAction(
  id: HotkeyActionId,
  event: ChordEvent,
  bindings = getEffectiveChords(),
): boolean {
  const chord = bindings[id];
  return chord !== undefined && chordEquals(chordOf(event), chord);
}

/**
 * The action a keydown triggers, or `null`. While a chord is being recorded
 * the matcher is inert, so the recorder sees the press first.
 */
export function actionForEvent(
  event: ChordEvent,
  allowed?: readonly HotkeyActionId[],
  bindings = getEffectiveChords(),
): HotkeyActionId | null {
  if (isRecording()) return null;
  const candidates = allowed ?? (Object.keys(bindings) as HotkeyActionId[]);
  for (const id of candidates) {
    if (matchesAction(id, event, bindings)) return id;
  }
  return null;
}
