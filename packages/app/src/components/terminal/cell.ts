import type { HistoryCell, TerminalColor } from "./xterm/protocol/types";
import { encodeColor } from "./xterm/protocol";
import { XtermCellData } from "./xterm/internals";

const FgFlags = {
  INVERSE: 0x4000000,
  BOLD: 0x8000000,
  UNDERLINE: 0x10000000,
} as const;
const BgFlags = {
  ITALIC: 0x4000000,
  DIM: 0x8000000,
} as const;

export function createCell(cell: HistoryCell): XtermCellData {
  // Stale cells keep their text and attributes but render in the theme's
  // muted foreground (palette 8 / brightBlack) so restored tails read as
  // not-current content.
  let fg = cell.stale
    ? encodeColor({ kind: "Indexed", value: 8 })
    : encodeColor(cell.fg);
  let bg = encodeColor(cell.bg);

  if (cell.bold) fg |= FgFlags.BOLD;
  if (cell.underline) fg |= FgFlags.UNDERLINE;
  if (cell.inverse) fg |= FgFlags.INVERSE;
  if (cell.italic) bg |= BgFlags.ITALIC;
  if (cell.dim) bg |= BgFlags.DIM;
  const code = cell.text.codePointAt(0) ?? 0;
  const combined = cell.text.length > 2;
  return {
    content: (combined ? 0x200000 : code) | (cell.width << 22),
    combinedData: combined ? cell.text : "",
    fg,
    bg,
    extended: { ext: 0, underlineStyle: 0, underlineColor: 0, urlId: 0 },
  };
}

export function blankCell(): HistoryCell {
  return {
    text: "",
    width: 1,
    wide_continuation: false,
    fg: { kind: "Named", value: 0 },
    bg: { kind: "Named", value: 0 },
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    inverse: false,
    stale: false,
  };
}
