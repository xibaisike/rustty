import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => ({
  searchWorkspaceFiles: vi.fn(),
  openFile: vi.fn(),
}));

vi.mock("../../../utils/fileApi", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../utils/fileApi")>();
  return { ...actual, searchWorkspaceFiles: h.searchWorkspaceFiles };
});

vi.mock("../../../dock/fileActions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../dock/fileActions")>();
  return { ...actual, openFile: h.openFile };
});

import { __resetCommandsForTests } from "../../../commands/registry";
import {
  __resetCommandPaletteForTests,
  getSharedCommandPaletteModel,
} from "../../../controller/CommandPaletteController";
import {
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../../../dock/controller/SurfaceZonesController";
import { EDITOR_SURFACE_ID } from "../../../dock/surface/surfaceInstances";
import {
  __resetSearchModeForTests,
  consumePendingSearchMode,
} from "../../../files/searchIntents";
import {
  __resetGlobalChordsForTests,
  installGlobalChords,
  onGlobalChord,
} from "../../../hotkeys/globalChords";
import { __resetHotkeysForTests } from "../../../hotkeys/store";
import { FileApiError } from "../../../utils/fileApi";
import { CommandPalette } from "../CommandPalette";

const MOD = /mac/i.test(navigator.userAgent)
  ? ({ metaKey: true } as const)
  : ({ ctrlKey: true } as const);

const filePage = (paths: string[]) => ({
  files: paths.map((path) => ({
    name: path.split("/").pop() ?? path,
    path,
    type: "file" as const,
    mtime: "",
  })),
  complete: true,
});

const input = () => screen.getByRole("combobox") as HTMLInputElement;
const backdrop = () =>
  document.querySelector("[data-command-palette]") as HTMLElement;
const listbox = () => screen.getByRole("listbox");
const options = () => within(listbox()).getAllByRole("option");

const optionAt = (index: number): HTMLElement => {
  const option = options()[index];
  if (!option) throw new Error(`missing option at index ${index}`);
  return option;
};

/** Open the palette the way the chord does, capturing a focused element. */
function openPal(restoreFocus: Element | null = null) {
  act(() => {
    getSharedCommandPaletteModel().open(restoreFocus);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  __resetHotkeysForTests();
  __resetCommandsForTests();
  __resetSearchModeForTests();
  __resetCommandPaletteForTests();
  resetSurfaceZonesStoreForTests();
  h.searchWorkspaceFiles.mockResolvedValue(filePage([]));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  __resetSearchModeForTests();
  document.body.innerHTML = "";
});

describe("overlay lifecycle (5.2)", () => {
  test("renders nothing while closed, a modal overlay above the shell when open", () => {
    const { container } = render(<CommandPalette />);
    expect(container.firstChild).toBeNull();

    openPal();
    expect(backdrop()).not.toBeNull();
    expect(screen.getByRole("dialog")).not.toBeNull();
  });

  test("the input is focused on open and the query resets between openings", () => {
    render(<CommandPalette />);
    openPal();
    expect(document.activeElement).toBe(input());

    fireEvent.change(input(), { target: { value: "config" } });
    act(() => {
      getSharedCommandPaletteModel().dismiss();
    });

    openPal();
    expect(input().value).toBe("");
    expect(document.activeElement).toBe(input());
  });

  test("Escape dismisses and restores the previously focused element", () => {
    render(<CommandPalette />);
    const before = document.createElement("button");
    document.body.appendChild(before);
    before.focus();

    openPal(before);
    expect(document.activeElement).toBe(input());

    fireEvent.keyDown(input(), { key: "Escape" });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(document.activeElement).toBe(before);
  });

  test("a pointer press outside the palette dismisses it without running anything", () => {
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: ">fin" } });
    expect(options().length).toBeGreaterThan(0);

    fireEvent.pointerDown(backdrop());
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(consumePendingSearchMode()).toBeNull(); // nothing ran

    // A press inside the palette box does not dismiss.
    openPal();
    const box = backdrop().querySelector(
      "[data-command-palette-box]",
    ) as HTMLElement;
    fireEvent.pointerDown(box);
    expect(screen.queryByRole("combobox")).not.toBeNull();
  });
});

describe("command mode (5.3)", () => {
  test("'>fin' lists the seeded search commands", () => {
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: ">fin" } });

    expect(options().map((option) => option.textContent)).toEqual([
      "Find in Files",
      "Find Files by Name",
    ]);
  });

  test("activating a command runs it and closes the palette", () => {
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: ">find in" } });

    fireEvent.click(optionAt(0));
    expect(consumePendingSearchMode()).toBe("content");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  test("a query with no matching commands shows an explicit empty state", () => {
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: ">zzz" } });

    expect(screen.queryAllByRole("option")).toEqual([]);
    expect(screen.getByText('No commands match "zzz".')).not.toBeNull();
  });
});

describe("filename fallback (5.4)", () => {
  test("a typed query debounces 300ms into one search call", async () => {
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: "config" } });

    expect(h.searchWorkspaceFiles).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(299);
    });
    expect(h.searchWorkspaceFiles).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect(h.searchWorkspaceFiles).toHaveBeenCalledTimes(1);
    expect(h.searchWorkspaceFiles).toHaveBeenCalledWith(
      "default",
      "config",
      "",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("results render workspace-relative paths; Enter opens the highlighted file and closes", async () => {
    h.searchWorkspaceFiles.mockResolvedValue(
      filePage(["src/config.ts", "config.md"]),
    );
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: "config" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(options().map((option) => option.textContent)).toEqual([
      "src/config.ts",
      "config.md",
    ]);

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(h.openFile).toHaveBeenCalledWith("config.md");
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  test("a 404 keeps the palette open with an unavailable notice", async () => {
    h.searchWorkspaceFiles.mockRejectedValue(
      new FileApiError(404, { error: "not_found", message: "Not found" }),
    );
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: "config" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(
      screen.getByText("File search is unavailable in this workspace."),
    ).not.toBeNull();
    expect(screen.getByRole("combobox")).not.toBeNull();
  });

  test("an empty query fires no request and shows hints plus recents", async () => {
    act(() => {
      openSurface(EDITOR_SURFACE_ID, "docs/a.md");
      openSurface(EDITOR_SURFACE_ID, "src/b.ts");
    });
    render(<CommandPalette />);
    openPal();
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });

    expect(h.searchWorkspaceFiles).not.toHaveBeenCalled();
    expect(
      screen.getByText("Type > to run a command. Type a name to find files."),
    ).not.toBeNull();
    // Most recently active first (the surface-zones activity stamp is a
    // monotonic counter, so open order is the recency order).
    expect(options().map((option) => option.textContent)).toEqual([
      "src/b.ts",
      "docs/a.md",
    ]);

    // Recents activate through the same file-open seam.
    fireEvent.click(optionAt(0));
    expect(h.openFile).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("combobox")).toBeNull();
  });
});

describe("the palette chord (5.5)", () => {
  // The controller subscribes module-level; installGlobalChords wires the
  // window listener once per process. Resetting chord listeners between
  // setups keeps module subscription intact only in this describe's order,
  // so the bus is reset BEFORE each test here and never elsewhere in the file.
  beforeEach(() => {
    __resetGlobalChordsForTests();
    // Re-subscribing mirrors the module-level subscription — the module ran
    // once at import; resets are scoped to this describe.
    onGlobalChord("palette.open", () => {
      getSharedCommandPaletteModel().open(document.activeElement);
    });
    installGlobalChords();
  });

  test("Ctrl+Shift+P opens the palette from a window keydown", () => {
    render(<CommandPalette />);
    expect(screen.queryByRole("combobox")).toBeNull();

    const event = new KeyboardEvent("keydown", {
      code: "KeyP",
      ...MOD,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(event);
    });

    expect(screen.getByRole("combobox")).not.toBeNull();
    expect(document.activeElement).toBe(input());
    expect(event.defaultPrevented).toBe(true);
  });

  test("the chord does not fire search.focus, and Ctrl+F never opens the palette", () => {
    const searchFocus = vi.fn();
    onGlobalChord("search.focus", searchFocus);
    render(<CommandPalette />);

    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          code: "KeyP",
          ...MOD,
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    expect(searchFocus).not.toHaveBeenCalled();
    expect(screen.getByRole("combobox")).not.toBeNull();

    act(() => {
      getSharedCommandPaletteModel().dismiss();
    });

    // Editor-local find: never swallowed, never opens the palette.
    const plainFind = new KeyboardEvent("keydown", {
      code: "KeyF",
      ...MOD,
      bubbles: true,
      cancelable: true,
    });
    act(() => {
      window.dispatchEvent(plainFind);
    });
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(plainFind.defaultPrevented).toBe(false);
    expect(searchFocus).not.toHaveBeenCalled();
  });
});

describe("keyboard navigation and listbox semantics (5.6)", () => {
  test("combobox wiring: expanded, controls the listbox, tracks the active descendant", async () => {
    h.searchWorkspaceFiles.mockResolvedValue(
      filePage(["a.ts", "b.ts", "c.ts"]),
    );
    render(<CommandPalette />);
    openPal();

    expect(input().getAttribute("aria-expanded")).toBe("true");
    expect(input().getAttribute("aria-controls")).toBe("command-palette-list");
    expect(listbox().id).toBe("command-palette-list");

    fireEvent.change(input(), { target: { value: "ts" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    expect(input().getAttribute("aria-activedescendant")).toBe(
      "command-palette-option-0",
    );
    expect(optionAt(0).getAttribute("aria-selected")).toBe("true");

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(input().getAttribute("aria-activedescendant")).toBe(
      "command-palette-option-1",
    );
    expect(optionAt(1).getAttribute("aria-selected")).toBe("true");
    expect(optionAt(0).getAttribute("aria-selected")).toBe("false");
    expect(optionAt(1).hasAttribute("data-highlighted")).toBe(true);
  });

  test("arrows clamp at the ends", async () => {
    h.searchWorkspaceFiles.mockResolvedValue(filePage(["a.ts", "b.ts"]));
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: "ts" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(input().getAttribute("aria-activedescendant")).toBe(
      "command-palette-option-0",
    );
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(input().getAttribute("aria-activedescendant")).toBe(
      "command-palette-option-1",
    );
  });

  test("Enter activates the highlighted entry exactly like a pointer click", async () => {
    h.searchWorkspaceFiles.mockResolvedValue(filePage(["a.ts", "b.ts"]));
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: "ts" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });

    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(h.openFile).toHaveBeenCalledWith("b.ts");

    openPal();
    fireEvent.change(input(), { target: { value: "ts" } });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    fireEvent.click(optionAt(1));
    expect(h.openFile).toHaveBeenNthCalledWith(2, "b.ts");
  });

  test("options expose count through the listbox; no stale options after a dead query", () => {
    render(<CommandPalette />);
    openPal();
    fireEvent.change(input(), { target: { value: ">fin" } });
    expect(screen.getAllByRole("option")).toHaveLength(2);

    fireEvent.change(input(), { target: { value: ">finz" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText('No commands match "finz".')).not.toBeNull();
    expect(input().getAttribute("aria-activedescendant")).toBeNull();
  });
});
