/**
 * Regression: hydrate() must advance the default `cell-N` id counter past
 * EVERY restored cell id, including markdown cells. Finalized run outputs
 * are markdown cells allocated from the same id factory, so a document whose
 * tail id belongs to a markdown cell used to leave the counter behind — the
 * next insert then re-allocated that id and the auto-save encode threw
 * `NotebookCodecError: notebook.md: duplicate cell id "cell-N"`.
 */
import { describe, expect, it } from "vitest";

import { docFromSnapshot, hydrationFromDoc } from "../../src/controllers/notebookDocMapping";
import { NotebookModel } from "../../src/models/NotebookModel";
import { decodeNotebookDoc, encodeNotebookDoc } from "../../src/persist/docCodec";

describe("hydrate id allocation", () => {
  it("advances the id counter past restored markdown cell ids", () => {
    // Pre-reload document: agent cell + finalized markdown output cell.
    const before = new NotebookModel();
    before.insertAgentCell({ prompt: "hello" }); // cell-1
    before.insertMarkdownCell({ text: "finalized output" }); // cell-2
    const savedText = encodeNotebookDoc(docFromSnapshot(before.getSnapshot()));

    // Reload: decode + hydrate into a fresh model (what open() does).
    const after = new NotebookModel();
    after.hydrate(hydrationFromDoc(decodeNotebookDoc(savedText)));

    // Inserting any cell kind must allocate a fresh, non-colliding id.
    expect(after.insertAgentCell({ prompt: "" })).toBe("cell-3");
    expect(() => encodeNotebookDoc(docFromSnapshot(after.getSnapshot()))).not.toThrow();
  });
});
