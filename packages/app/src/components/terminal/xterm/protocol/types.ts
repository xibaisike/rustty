export interface HistoryMetadata {
  generation: number;
  revision: number;
  columns: number;
  screen_start: number;
  end_row: number;
  screen_rows: number;
  oldest_row: number;
}

/** Session context pushed by the server (';' frame): cwd + Git state. */
export interface SessionMetadata {
  cwd: string | null;
  git_branch: string | null;
  git_commit: string | null;
  /** Resolved shell (or spawned program) reported at PTY spawn. */
  shell: string | null;
}

/**
 * OSC 52 event relayed by the backend VT parser ('c' frame): a copy with a
 * base64 `data` payload, or a clipboard read query with `data: null`. Queries
 * are answered by writing the (base64) clipboard contents back to the PTY.
 */
export interface ClipboardRequest {
  selector: string;
  data: string | null;
}

/**
 * Dynamic color query relayed by the backend VT parser ('q' frame): the
 * child application asked for the terminal's foreground (OSC 10),
 * background (OSC 11), or a palette entry (OSC 4). Answered with the
 * frontend's theme colors, written back to the PTY as an OSC reply.
 */
export interface ColorQuery {
  kind: "foreground" | "background" | "palette";
  /** Palette entry index; only present when `kind` is "palette". */
  index?: number;
}

export interface HistoryRequest {
  generation: number;
  before: number;
  limit: number;
}

export interface HistoryPage {
  generation: number;
  start: number;
  end: number;
  oldest_row: number;
  rows: HistoryRow[];
}

export interface HistoryError {
  generation: number;
  oldest_row: number;
  screen_start: number;
  message: string;
}

/**
 * Find-in-history request sent as a `7` frame. The flags default to false
 * when omitted, so minimal clients may send just id+generation+query.
 */
export interface SearchRequest {
  id: number;
  generation: number;
  query: string;
  case_sensitive?: boolean;
  whole_word?: boolean;
  regex?: boolean;
}

/** One match: [absolute display row, visible cell column, column span]. */
export type SearchMatch = [row: number, col: number, len: number];

/** `r` frame: ordered matches for a SearchRequest, in history order. */
export interface SearchResults {
  id: number;
  generation: number;
  total: number;
  truncated: boolean;
  matches: SearchMatch[];
}

export type SearchErrorKind = "stale-generation" | "invalid-regex";

/** `e` frame: search failed; `generation` is the session's current one. */
export interface SearchError {
  id: number;
  generation: number;
  kind: SearchErrorKind;
  message: string;
}

export interface HistoryRow {
  wrapped: boolean;
  cells: HistoryCell[];
}

export interface HistoryCell {
  text: string;
  width: number;
  wide_continuation: boolean;
  fg: TerminalColor;
  bg: TerminalColor;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  inverse: boolean;
  stale: boolean;
}

export type TerminalColor =
  | { kind: "Named"; value: number }
  | { kind: "Indexed"; value: number }
  | { kind: "Rgb"; value: [number, number, number] };

export type ActiveScreen = "normal" | "alternate";

export interface CursorState {
  row: number;
  column: number;
  visible: boolean;
}

export interface TerminalModes {
  application_cursor: boolean;
  application_keypad: boolean;
  insert_mode: boolean;
  origin_mode: boolean;
  warparound: boolean;
  bracketed_paste: boolean;
  mouse_tracking: number;
  mouse_encoding: number;
}

export interface ScreenCellRun {
  row: number;
  column: number;
  wrapped: boolean;
  cells: HistoryCell[];
}

export interface ScreenDiff {
  generation: number;
  base_revision: number;
  revision: number;
  active_screen: ActiveScreen;
  screen_rows: number;
  columns: number;
  cell_runs: ScreenCellRun[];
  cursor: CursorState;
  modes: TerminalModes;
  title: string | null;
}

export interface ScreenSnapshot {
  generation: number;
  revision: number;
  active_screen: ActiveScreen;
  screen_rows: number;
  columns: number;
  screen: HistoryRow[];
  cursor: CursorState;
  modes: TerminalModes;
  title: string | null;
}
