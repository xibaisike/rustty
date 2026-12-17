import { asObject } from "@ttyx/vscode-protocol";
import type { EditorSelection } from "./port.js";

/** The editor a call names; whether the port still holds it is the port's business. */
export function editorIdOf(value: unknown): string {
  if (typeof value !== "string" || value === "") {
    throw new Error("the call names no editor");
  }
  return value;
}

/**
 * The selection a call carries, as the editor names one. The protocol's
 * selection is an anchor and a head; the range between them is ordered the way
 * the editor's own range is, so a selection made backwards still names the
 * range it covers.
 */
export function selectionOf(value: unknown): EditorSelection {
  const record = asObject(value);
  const anchorLine = record?.selectionStartLineNumber;
  const anchorColumn = record?.selectionStartColumn;
  const headLine = record?.positionLineNumber;
  const headColumn = record?.positionColumn;
  if (
    typeof anchorLine !== "number" ||
    typeof anchorColumn !== "number" ||
    typeof headLine !== "number" ||
    typeof headColumn !== "number"
  ) {
    throw new Error("the call names no selection");
  }
  const backwards =
    anchorLine > headLine ||
    (anchorLine === headLine && anchorColumn > headColumn);
  return {
    selectionStartLineNumber: anchorLine,
    selectionStartColumn: anchorColumn,
    positionLineNumber: headLine,
    positionColumn: headColumn,
    startLineNumber: backwards ? headLine : anchorLine,
    startColumn: backwards ? headColumn : anchorColumn,
    endLineNumber: backwards ? anchorLine : headLine,
    endColumn: backwards ? anchorColumn : headColumn,
  };
}
