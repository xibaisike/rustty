/**
 * The global keyboard catalog (app-hotkeys spec): one chord shape shared by
 * the shell and the terminal, the action list with its platform-aware
 * defaults, and the display helpers the Hotkeys section uses.
 *
 * Chords match on `KeyboardEvent.code` plus exact modifier booleans, so a
 * binding survives layout changes and Shift+digit keeps reporting `Digit1`.
 */

export type HotkeyActionId =
  | "sidebar.toggle"
  | "zone.right.toggle"
  | `surface.activate.${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10}`
  | "terminal.find"
  | "search.focus"
  | "palette.open"
  | "output.toggle"
  | "ext-views.toggle";

export interface Chord {
  code: string;
  meta: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

export type Platform = "mac" | "other";

export interface HotkeyAction {
  id: HotkeyActionId;
  label: string;
  group: string;
}

export const HOTKEY_ACTIONS: readonly HotkeyAction[] = [
  { id: "sidebar.toggle", label: "Toggle sidebar", group: "Layout" },
  { id: "zone.right.toggle", label: "Toggle right zone", group: "Layout" },
  ...Array.from({ length: 10 }, (_, index) => {
    const position = index + 1;
    return {
      id: `surface.activate.${position}` as HotkeyActionId,
      label: `Activate surface ${position}`,
      group: "Surfaces",
    };
  }),
  { id: "terminal.find", label: "Find in terminal", group: "Terminal" },
  { id: "search.focus", label: "Focus workspace search", group: "Search" },
  { id: "palette.open", label: "Command palette", group: "Search" },
  { id: "output.toggle", label: "Toggle output panel", group: "Layout" },
  { id: "ext-views.toggle", label: "Toggle extension views", group: "Layout" },
];

const DEFAULT_CODES: ReadonlyArray<
  readonly [HotkeyActionId, string, boolean?]
> = [
  ["sidebar.toggle", "KeyB"],
  ["zone.right.toggle", "KeyJ"],
  ["surface.activate.1", "Digit1"],
  ["surface.activate.2", "Digit2"],
  ["surface.activate.3", "Digit3"],
  ["surface.activate.4", "Digit4"],
  ["surface.activate.5", "Digit5"],
  ["surface.activate.6", "Digit6"],
  ["surface.activate.7", "Digit7"],
  ["surface.activate.8", "Digit8"],
  ["surface.activate.9", "Digit9"],
  ["surface.activate.10", "Digit0"],
  ["terminal.find", "KeyF"],
  ["search.focus", "KeyF", true],
  ["palette.open", "KeyP", true],
  ["output.toggle", "KeyU", true],
  ["ext-views.toggle", "KeyX", true],
];

const ACTION_IDS: ReadonlySet<string> = new Set(
  HOTKEY_ACTIONS.map((action) => action.id),
);

export function isHotkeyActionId(value: unknown): value is HotkeyActionId {
  return typeof value === "string" && ACTION_IDS.has(value);
}

export function isChord(value: unknown): value is Chord {
  if (typeof value !== "object" || value === null) return false;
  const chord = value as Partial<Chord>;
  return (
    typeof chord.code === "string" &&
    chord.code.length > 0 &&
    typeof chord.meta === "boolean" &&
    typeof chord.ctrl === "boolean" &&
    typeof chord.alt === "boolean" &&
    typeof chord.shift === "boolean"
  );
}

export function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "other";
  const source = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
  return /mac/i.test(source) ? "mac" : "other";
}

/** The catalog's default chords, resolved for `platform`. */
export function defaultChords(
  platform: Platform = detectPlatform(),
): Record<HotkeyActionId, Chord> {
  const mod =
    platform === "mac"
      ? { meta: true, ctrl: false }
      : { meta: false, ctrl: true };
  const entries = DEFAULT_CODES.map(([id, code, shift]) => [
    id,
    { code, ...mod, alt: false, shift: shift === true },
  ]);
  return Object.fromEntries(entries) as Record<HotkeyActionId, Chord>;
}

export function chordEquals(a: Chord, b: Chord): boolean {
  return (
    a.code === b.code &&
    a.meta === b.meta &&
    a.ctrl === b.ctrl &&
    a.alt === b.alt &&
    a.shift === b.shift
  );
}

export function actionLabel(id: HotkeyActionId): string {
  return HOTKEY_ACTIONS.find((action) => action.id === id)?.label ?? id;
}

const KEY_LABELS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Space: "Space",
  Enter: "Enter",
  Escape: "Esc",
  Tab: "Tab",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
};

export function keyLabel(code: string): string {
  if (KEY_LABELS[code]) return KEY_LABELS[code];
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return `Num ${code.slice(6)}`;
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  return code;
}

/** Human-readable chord, in the platform's modifier names. */
export function formatChord(
  chord: Chord,
  platform: Platform = detectPlatform(),
): string {
  const parts: string[] = [];
  if (chord.ctrl) parts.push("Ctrl");
  if (chord.alt) parts.push(platform === "mac" ? "Option" : "Alt");
  if (chord.shift) parts.push("Shift");
  if (chord.meta) parts.push(platform === "mac" ? "Cmd" : "Meta");
  parts.push(keyLabel(chord.code));
  return parts.join("+");
}
