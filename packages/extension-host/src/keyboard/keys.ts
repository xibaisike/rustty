/**
 * The keys a contributed keybinding names, matched against what a browser
 * reports for a key press. A keybinding is one or more chords separated by
 * spaces (`g g` is two presses of `g`), and a chord is the modifiers plus the
 * key itself. The modifiers a chord names must all be held, and no other.
 */

/** A key press, as the DOM reports it. */
export interface HostKeyEvent {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}

export interface Chord {
  readonly ctrl: boolean;
  readonly shift: boolean;
  readonly alt: boolean;
  readonly meta: boolean;
  /** The `KeyboardEvent.key` value the chord is for. */
  readonly key: string;
}

/** The keys a keybinding names, and the `KeyboardEvent.key` they report. */
const NAMED_KEYS: Readonly<Record<string, string>> = {
  escape: "Escape",
  esc: "Escape",
  tab: "Tab",
  enter: "Enter",
  return: "Enter",
  backspace: "Backspace",
  delete: "Delete",
  del: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  up: "ArrowUp",
  down: "ArrowDown",
  space: " ",
};

const MODIFIERS = new Set(["ctrl", "shift", "alt", "meta", "cmd", "win"]);

/**
 * The parts of one chord: its modifiers and its key. A chord that names the
 * plus key writes it as the last of two pluses, so `ctrl++` is control and
 * plus, while `ctrl+` names no key at all.
 */
function splitChord(chord: string): {
  readonly modifiers: readonly string[];
  readonly key: string;
} | null {
  if (chord === "+") return { modifiers: [], key: "+" };
  const parts = chord.endsWith("++")
    ? chord.slice(0, -2).split("+")
    : chord.split("+");
  const key = chord.endsWith("++") ? "+" : parts.pop();
  if (key === undefined || key === "") return null;
  for (const modifier of parts) {
    if (!MODIFIERS.has(modifier.toLowerCase())) return null;
  }
  return { modifiers: parts, key };
}

/**
 * The chords a keybinding names, or null when it names none this can read.
 * `commandKey` is what `cmd` stands for, which the platform decides.
 */
export function parseKey(
  key: string,
  commandKey: "ctrl" | "meta",
): readonly Chord[] | null {
  const chords: Chord[] = [];
  for (const part of key.trim().split(/\s+/)) {
    const split = splitChord(part);
    if (!split) return null;
    const modifiers = split.modifiers.map((modifier) => modifier.toLowerCase());
    const named = NAMED_KEYS[split.key.toLowerCase()];
    const value = named ?? split.key;
    chords.push({
      ctrl:
        modifiers.includes("ctrl") ||
        (commandKey === "ctrl" && modifiers.includes("cmd")),
      shift: modifiers.includes("shift"),
      alt: modifiers.includes("alt"),
      meta:
        modifiers.includes("meta") ||
        modifiers.includes("win") ||
        (commandKey === "meta" && modifiers.includes("cmd")),
      key: value,
    });
  }
  return chords.length > 0 ? chords : null;
}

/**
 * Whether the chord is the key press, with every modifier it names held and
 * no other. The key itself compares without case, because a browser reports
 * the character a key produces — `J` for `shift+j`, and for `j` under caps
 * lock — while the modifiers say which of them was pressed.
 */
export function chordMatches(chord: Chord, event: HostKeyEvent): boolean {
  if (
    chord.ctrl !== event.ctrlKey ||
    chord.shift !== event.shiftKey ||
    chord.alt !== event.altKey ||
    chord.meta !== event.metaKey
  ) {
    return false;
  }
  return event.key.toLowerCase() === chord.key.toLowerCase();
}
