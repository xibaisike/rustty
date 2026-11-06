// derived from: ttyx/packages/app/src/hotkeys/matcher.ts @ 15aff70
// ttyx/packages/app/src/hotkeys/types.ts @ 15aff70
// ttyx/packages/app/src/dock/controller/ShellLayoutController.ts @ 15aff70
// ttyx/packages/app/src/dock/models/ShellLayoutModel.ts @ 15aff70
// Adaptations: the app's whole rebindable catalog stays behind; the kit takes
// the shell's three chord groups already resolved to { code, modifiers } and
// owns the capture-phase listener and the digit-hold order-number reveal
// timing. Matching stays on `KeyboardEvent.code` plus exact modifiers, so a
// rebind survives every layout.
// provenance: extract-dock-layout-into-ui-kit (openspec)

import { useEffect, useRef, useState } from "react";

/** One chord: a key `code` with exact modifier booleans. */
export interface DockShellChord {
  code: string;
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

/** The shell's chord groups, resolved to chords by the caller. */
export interface DockShellChordSet {
  /** Toggle the session sidebar (Mod+B by default). */
  toggleSidebar: DockShellChord;
  /** Toggle the right zone (Mod+J by default). */
  toggleRightZone: DockShellChord;
  /** Activate the Nth visible surface (Mod+1..0 by default), 0-based array. */
  activateSurface: readonly DockShellChord[];
}

/** The shell intents each chord maps to, supplied by the caller. */
export interface DockShellKeyboardIntents {
  onToggleSidebar: () => void;
  onToggleRightZone: () => void;
  /** `position` is 1-based: the Nth visible surface. */
  onActivateSurface: (position: number) => void;
}

export interface DockShellKeyboardOptions {
  /** False (or a predicate) disables chord matching while it holds — the
   * app's chord recorder pauses the shell this way. Modifier tracking still
   * runs. */
  enabled?: boolean | (() => boolean);
  /** How long a held chord modifier waits before the rail reveals order
   * numbers. */
  revealHoldDelayMs?: number;
}

const DEFAULT_HOLD_DELAY_MS = 500;

function chordMatches(chord: DockShellChord, event: KeyboardEvent): boolean {
  return (
    chord.code === event.code &&
    chord.ctrl === event.ctrlKey &&
    chord.meta === event.metaKey &&
    chord.alt === event.altKey &&
    chord.shift === event.shiftKey
  );
}

/**
 * The shell's keyboard seam: a capture-phase window listener that routes the
 * shell's chords (toggle sidebar, toggle right zone, activate the Nth
 * surface) to caller intents, stopPropagation/preventDefault so a focused
 * xterm or editor never sees a matched chord, and the hold-to-reveal timing
 * that lights the context rail's order numbers while the chord modifier is
 * held. Returns `revealOrderNumbers` for the caller to feed the rail's
 * `showOrderNumbers`.
 */
export function useDockShellKeyboard(
  chords: DockShellChordSet | (() => DockShellChordSet),
  intents: DockShellKeyboardIntents,
  options: DockShellKeyboardOptions = {},
): { revealOrderNumbers: boolean } {
  const [revealOrderNumbers, setRevealOrderNumbers] = useState(false);

  // Latest-argument refs: the window listener registers once and reads the
  // current chords/intents/options at press time. `chords` may be a live
  // resolver so a rebind (the app's catalog) lands on the very next press
  // without re-rendering the shell.
  const chordsRef = useRef(chords);
  chordsRef.current = chords;
  const intentsRef = useRef(intents);
  intentsRef.current = intents;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  // Hold-to-reveal machinery: which chord modifiers are held (Control and
  // Meta may both be down), the arm timer, and whether a digit already
  // consumed this hold's reveal.
  const chordHeldRef = useRef(new Set<string>());
  const chordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chordConsumedRef = useRef(false);

  const setReveal = (reveal: boolean): void => {
    setRevealOrderNumbers(reveal);
  };

  const disarm = (): void => {
    if (chordTimerRef.current !== null) {
      clearTimeout(chordTimerRef.current);
      chordTimerRef.current = null;
    }
    setReveal(false);
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const current = optionsRef.current;
      const revealHoldDelayMs =
        current.revealHoldDelayMs ?? DEFAULT_HOLD_DELAY_MS;

      // Modifier bookkeeping runs even while matching is disabled (the app's
      // recorder still sees the held state; only the actions are gated).
      const key = event.key.toLowerCase();
      if (key === "control" || key === "meta") {
        chordHeldRef.current.add(key);
        if (!chordConsumedRef.current && chordTimerRef.current === null) {
          chordTimerRef.current = setTimeout(() => {
            chordTimerRef.current = null;
            setReveal(true);
          }, revealHoldDelayMs);
        }
      }

      const enabled = current.enabled;
      if (enabled === false || (typeof enabled === "function" && !enabled())) {
        return;
      }

      const currentChords = chordsRef.current;
      const bindings =
        typeof currentChords === "function" ? currentChords() : currentChords;
      const actions = intentsRef.current;

      if (chordMatches(bindings.toggleSidebar, event)) {
        event.preventDefault();
        event.stopPropagation();
        actions.onToggleSidebar();
        return;
      }
      if (chordMatches(bindings.toggleRightZone, event)) {
        event.preventDefault();
        event.stopPropagation();
        actions.onToggleRightZone();
        return;
      }
      const position = bindings.activateSurface.findIndex((chord) =>
        chordMatches(chord, event),
      );
      if (position >= 0) {
        event.preventDefault();
        event.stopPropagation();
        // The digit press consumes this hold's number reveal.
        chordConsumedRef.current = true;
        disarm();
        actions.onActivateSurface(position + 1);
      }
    };

    const handleKeyUp = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (key !== "control" && key !== "meta") return;
      chordHeldRef.current.delete(key);
      if (chordHeldRef.current.size > 0) return;
      chordConsumedRef.current = false;
      disarm();
    };

    const handleBlur = (): void => {
      chordHeldRef.current.clear();
      chordConsumedRef.current = false;
      disarm();
    };

    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("keyup", handleKeyUp, true);
    window.addEventListener("blur", handleBlur);
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("keyup", handleKeyUp, true);
      window.removeEventListener("blur", handleBlur);
    };
  }, []);

  // Drop the pending chord timer when the mount goes away.
  useEffect(() => {
    return () => {
      if (chordTimerRef.current !== null) {
        clearTimeout(chordTimerRef.current);
        chordTimerRef.current = null;
      }
    };
  }, []);

  return { revealOrderNumbers };
}