import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  __resetRevealIntentForTests,
  consumePendingReveal,
} from "../../files/revealIntent";
import { addRoutingRule, resetFileRouting } from "../../files/store";
import { openSurface } from "../controller/SurfaceZonesController";
import { openFile } from "../fileActions";
import { openVimFile } from "../sessionActions";

vi.mock("../controller/SurfaceZonesController", () => ({
  openSurface: vi.fn(),
}));

vi.mock("../sessionActions", () => ({
  openVimFile: vi.fn(),
}));

/**
 * The file-open seam's reveal option (add-workspace-content-search, task
 * 3.3): text targets get a pending reveal consumed by the Monaco editor;
 * alternate editors open plain — the intent never reaches them.
 */
describe("openFile reveal option", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFileRouting();
    __resetRevealIntentForTests();
  });

  test("stores a pending reveal for monaco-routed text files", () => {
    openFile("src/tool.ts", { reveal: { line: 4, column: 2 } });

    expect(openSurface).toHaveBeenCalledWith("editor", "src/tool.ts", {
      home: "center",
    });
    expect(consumePendingReveal("src/tool.ts")).toEqual({
      line: 4,
      column: 2,
    });
  });

  test("re-reveals an already opened file", () => {
    openFile("src/tool.ts");
    openFile("src/tool.ts", { reveal: { line: 9, column: 1 } });
    expect(consumePendingReveal("src/tool.ts")).toEqual({
      line: 9,
      column: 1,
    });
  });

  test("alternate editors ignore the reveal intent", () => {
    addRoutingRule("py", "vim");
    addRoutingRule("ipynb", "notebook");

    openFile("src/tool.py", { reveal: { line: 4, column: 2 } });
    expect(openVimFile).toHaveBeenCalledWith("src/tool.py", "center");
    expect(consumePendingReveal("src/tool.py")).toBeNull();

    openFile("notes/book.ipynb", { reveal: { line: 4, column: 2 } });
    expect(openSurface).toHaveBeenCalledWith("notebook", "notes/book.ipynb", {
      home: "center",
    });
    expect(consumePendingReveal("notes/book.ipynb")).toBeNull();
  });

  test("a plain open stores nothing", () => {
    openFile("src/tool.ts");
    expect(consumePendingReveal("src/tool.ts")).toBeNull();
  });
});
