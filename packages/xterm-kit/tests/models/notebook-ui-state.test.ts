/**
 * NotebookUIState (UIUX.md §2.4): tab selection + block collapse are
 * view-local, shared across the outline/rail and the tab strip, and never
 * touch the document snapshot.
 */
import { describe, expect, it, vi } from "vitest";

import { NotebookUIState } from "../../src/models/NotebookUIState";

describe("NotebookUIState", () => {
  it("starts empty and notifies subscribers only on real changes", () => {
    const ui = new NotebookUIState();
    const listener = vi.fn();
    ui.subscribe(listener);
    expect(ui.getSnapshot()).toMatchObject({ selectedRunByCell: {}, collapsedByCell: {} });
    ui.selectRun("cell-1", undefined); // no-op
    ui.setCollapsed("cell-1", false); // no-op
    expect(listener).not.toHaveBeenCalled();
    ui.selectRun("cell-1", "run-1");
    expect(listener).toHaveBeenCalledTimes(1);
    expect(ui.getSnapshot().selectedRunByCell["cell-1"]).toBe("run-1");
  });

  it("returns a cached snapshot reference until something changes", () => {
    const ui = new NotebookUIState();
    const first = ui.getSnapshot();
    expect(ui.getSnapshot()).toBe(first);
    ui.setCollapsed("cell-1", true);
    expect(ui.getSnapshot()).not.toBe(first);
  });

  it("forgets a deleted run's selection and can go back to follow-newest", () => {
    const ui = new NotebookUIState();
    ui.selectRun("cell-1", "run-2");
    ui.forgetRun("cell-1", "run-2");
    expect(ui.getSnapshot().selectedRunByCell["cell-1"]).toBeUndefined();
    ui.selectRun("cell-1", "run-1");
    ui.selectRun("cell-1", undefined);
    expect(ui.getSnapshot().selectedRunByCell["cell-1"]).toBeUndefined();
  });

  it("tracks collapse per cell and resets wholesale", () => {
    const ui = new NotebookUIState();
    ui.setCollapsed("cell-1", true);
    ui.setCollapsed("cell-2", true);
    expect(ui.isCollapsed("cell-1")).toBe(true);
    ui.setCollapsed("cell-1", false);
    expect(ui.isCollapsed("cell-1")).toBe(false);
    expect(ui.isCollapsed("cell-2")).toBe(true);
    ui.reset();
    expect(ui.isCollapsed("cell-2")).toBe(false);
  });
});
