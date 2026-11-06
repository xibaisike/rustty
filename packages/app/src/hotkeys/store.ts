/**
 * The hotkey store (design D3): default chords, per-action overrides, and the
 * effective binding map that both the shell and the terminal match against.
 *
 * Persisted as `{ v: 1, data: { overrides } }` under `ttyd-hotkeys`. The
 * parser drops unknown actions and malformed chords instead of rejecting the
 * whole payload, so one bad entry cannot reset every other binding.
 */

import { useSyncExternalStore } from "react";

import { createPersistedStore } from "../settings/persistence";
import {
  type Chord,
  chordEquals,
  defaultChords,
  HOTKEY_ACTIONS,
  type HotkeyActionId,
  isChord,
  isHotkeyActionId,
} from "./types";

export interface HotkeyState {
  overrides: Partial<Record<HotkeyActionId, Chord>>;
}

export type SetChordResult =
  | { ok: true }
  | { ok: false; owner: HotkeyActionId };

const store = createPersistedStore<HotkeyState>({
  key: "ttyd-hotkeys",
  version: 1,
  defaults: () => ({ overrides: {} }),
  parse: (value) => {
    if (typeof value !== "object" || value === null) return null;
    const raw = (value as { overrides?: unknown }).overrides;
    if (typeof raw !== "object" || raw === null || Array.isArray(raw))
      return null;
    const overrides: Partial<Record<HotkeyActionId, Chord>> = {};
    for (const [id, chord] of Object.entries(raw)) {
      if (!isHotkeyActionId(id) || !isChord(chord)) continue;
      overrides[id] = { ...chord };
    }
    return { overrides };
  },
});

const DEFAULTS = defaultChords();

/**
 * Effective bindings, cached by state reference: `useSyncExternalStore`
 * requires a stable snapshot between notifications.
 */
let cachedState: HotkeyState | null = null;
let cachedBindings: Record<HotkeyActionId, Chord> | null = null;

export function getEffectiveChords(): Record<HotkeyActionId, Chord> {
  const state = store.get();
  if (state === cachedState && cachedBindings) return cachedBindings;
  const bindings = { ...DEFAULTS };
  for (const [id, chord] of Object.entries(state.overrides)) {
    if (isHotkeyActionId(id) && chord) bindings[id] = chord;
  }
  cachedState = state;
  cachedBindings = bindings;
  return bindings;
}

export function getChord(id: HotkeyActionId): Chord {
  return getEffectiveChords()[id];
}

export function getDefaultChord(id: HotkeyActionId): Chord {
  return DEFAULTS[id];
}

export function isOverridden(id: HotkeyActionId): boolean {
  return store.get().overrides[id] !== undefined;
}

/** A press being recorded: matching pauses so the chord never fires. */
let recording = false;
const recordingListeners = new Set<(active: boolean) => void>();

export function isRecording(): boolean {
  return recording;
}

export function setRecording(active: boolean): void {
  if (recording === active) return;
  recording = active;
  for (const listener of recordingListeners) listener(active);
}

export function subscribeRecording(
  listener: (active: boolean) => void,
): () => void {
  recordingListeners.add(listener);
  return () => {
    recordingListeners.delete(listener);
  };
}

/**
 * Bind `id` to `chord`. A chord already used by another action is refused and
 * the owner is named. Binding an action to its own current chord is a no-op
 * success; binding to its default clears the override.
 */
export function setChord(id: HotkeyActionId, chord: Chord): SetChordResult {
  const bindings = getEffectiveChords();
  for (const action of HOTKEY_ACTIONS) {
    if (action.id === id) continue;
    if (chordEquals(bindings[action.id], chord)) {
      return { ok: false, owner: action.id };
    }
  }
  const overrides = { ...store.get().overrides };
  if (chordEquals(DEFAULTS[id], chord)) {
    delete overrides[id];
  } else {
    overrides[id] = { ...chord };
  }
  store.set({ overrides });
  return { ok: true };
}

export function resetChord(id: HotkeyActionId): void {
  const overrides = { ...store.get().overrides };
  delete overrides[id];
  store.set({ overrides });
}

export function resetAllChords(): void {
  store.set({ overrides: {} });
}

export function subscribeHotkeys(listener: () => void): () => void {
  return store.subscribe(listener);
}

export function useEffectiveChords(): Record<HotkeyActionId, Chord> {
  return useSyncExternalStore(
    subscribeHotkeys,
    getEffectiveChords,
    getEffectiveChords,
  );
}

export function useRecording(): boolean {
  return useSyncExternalStore(subscribeRecording, isRecording, isRecording);
}

/** @internal Test isolation: drop overrides without touching other stores. */
export function __resetHotkeysForTests(): void {
  store.set({ overrides: {} });
  setRecording(false);
}
