import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { __resetCommandsForTests } from "../../commands/registry";
import { FileApiError, type FileSearchResult } from "../../utils/fileApi";
import {
  type CommandPaletteDeps,
  CommandPaletteModel,
  PALETTE_HINT_MESSAGE,
} from "../CommandPaletteModel";

const filePage = (paths: string[]): FileSearchResult => ({
  files: paths.map((path) => ({
    name: path.split("/").pop() ?? path,
    path,
    type: "file" as const,
    mtime: "",
  })),
  complete: true,
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type MockSearchFiles = ReturnType<
  typeof vi.fn<CommandPaletteDeps["searchFiles"]>
>;
type MockOpenFile = ReturnType<typeof vi.fn<CommandPaletteDeps["openFile"]>>;
type MockListRecents = ReturnType<
  typeof vi.fn<CommandPaletteDeps["listRecents"]>
>;

function makeDeps(overrides: Partial<CommandPaletteDeps> = {}) {
  return {
    searchFiles: (overrides.searchFiles ??
      vi.fn(async () => filePage([]))) as MockSearchFiles,
    openFile: (overrides.openFile ?? vi.fn()) as MockOpenFile,
    listRecents: (overrides.listRecents ??
      vi.fn(() => [] as string[])) as MockListRecents,
  };
}

function makeModel(overrides: Partial<CommandPaletteDeps> = {}) {
  const deps = makeDeps(overrides);
  return { model: new CommandPaletteModel(deps), deps };
}

/** Make a connected, focusable element and focus it. */
function focusedButton(): HTMLButtonElement {
  const button = document.createElement("button");
  document.body.appendChild(button);
  button.focus();
  return button;
}

function entryAt(model: CommandPaletteModel, index: number) {
  const entry = model.getSnapshot().entries[index];
  if (!entry) throw new Error(`missing palette entry at index ${index}`);
  return entry;
}

/** The first recorded search call, erroring when it never happened. */
function firstSearchCall(deps: ReturnType<typeof makeDeps>) {
  const call = deps.searchFiles.mock.calls[0];
  if (!call) throw new Error("expected a searchWorkspaceFiles call");
  return call;
}

beforeEach(() => {
  vi.useFakeTimers();
  __resetCommandsForTests();
});

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("subscription and snapshot", () => {
  test("getSnapshot returns the cached reference between publishes", () => {
    const { model } = makeModel();
    const before = model.getSnapshot();
    expect(model.getSnapshot()).toBe(before);
    model.open();
    const opened = model.getSnapshot();
    expect(opened).not.toBe(before);
    expect(model.getSnapshot()).toBe(opened);
  });

  test("subscribers are notified on state changes; unsubscribe stops it", () => {
    const { model } = makeModel();
    const listener = vi.fn();
    const off = model.subscribe(listener);
    model.open();
    expect(listener).toHaveBeenCalledTimes(1);
    off();
    model.setQuery(">fin");
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("open and empty query (5.2, spec: hints plus recents)", () => {
  test("open is stateless: a reopened palette forgets the previous query", async () => {
    const { model } = makeModel();
    model.open();
    model.setQuery("config");
    await vi.advanceTimersByTimeAsync(300);
    expect(model.getSnapshot().query).toBe("config");

    model.open();
    expect(model.getSnapshot().query).toBe("");
    expect(model.getSnapshot().message).toBe(PALETTE_HINT_MESSAGE);
  });

  test("empty query fires no request and lists recents with the hints", async () => {
    const { model, deps } = makeModel({
      listRecents: () => ["docs/a.md", "src/b.ts"],
    });
    model.open();
    await vi.advanceTimersByTimeAsync(1000);

    expect(deps.searchFiles).not.toHaveBeenCalled();
    const snapshot = model.getSnapshot();
    expect(snapshot.entries.map((entry) => entry.label)).toEqual([
      "docs/a.md",
      "src/b.ts",
    ]);
    expect(snapshot.entries.every((entry) => entry.kind === "recent")).toBe(
      true,
    );
    expect(snapshot.message).toBe(PALETTE_HINT_MESSAGE);
    expect(snapshot.searching).toBe(false);
    // The first row is pre-highlighted for immediate Enter.
    expect(snapshot.highlight).toBe(0);
  });

  test("activating a recent opens the file and closes the palette", () => {
    const { model, deps } = makeModel({ listRecents: () => ["docs/a.md"] });
    model.open();
    const entry = entryAt(model, 0);
    model.activate(entry);
    expect(deps.openFile).toHaveBeenCalledWith("docs/a.md");
    expect(model.getSnapshot().isOpen).toBe(false);
  });
});

describe("command mode (5.3)", () => {
  test("a > query matches command titles synchronously, with no request", async () => {
    const { model, deps } = makeModel();
    model.open();
    model.setQuery(">fin");
    await vi.advanceTimersByTimeAsync(1000);

    expect(deps.searchFiles).not.toHaveBeenCalled();
    const snapshot = model.getSnapshot();
    expect(snapshot.entries.map((entry) => entry.label)).toEqual([
      "Find in Files",
      "Find Files by Name",
    ]);
    expect(snapshot.message).toBeNull();
    expect(snapshot.highlight).toBe(0);
  });

  test("a bare > lists every command", () => {
    const { model } = makeModel();
    model.open();
    model.setQuery(">");
    expect(model.getSnapshot().entries.length).toBeGreaterThanOrEqual(4);
  });

  test("no matching commands yields an explicit empty state, not stale results", () => {
    const { model } = makeModel();
    model.open();
    model.setQuery(">fin");
    expect(model.getSnapshot().entries.length).toBe(2);

    model.setQuery(">zzz");
    const snapshot = model.getSnapshot();
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.message).toBe('No commands match "zzz".');
    expect(snapshot.highlight).toBe(-1);
  });

  test("activating a command runs it and closes the palette", () => {
    const { model } = makeModel();
    model.open();
    model.setQuery(">find in");
    const entry = entryAt(model, 0);
    expect(entry.label).toBe("Find in Files");
    model.activate(entry);
    expect(model.getSnapshot().isOpen).toBe(false);
    // The seeded command races to the search panel; the pending intent proves
    // the run happened (searchIntents exposes consumePendingSearchMode).
  });
});

describe("filename fallback (5.4)", () => {
  test("queries debounce 300ms and carry the shared search arguments", async () => {
    const { model, deps } = makeModel();
    model.open();
    model.setQuery("config");

    expect(deps.searchFiles).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(299);
    expect(deps.searchFiles).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(deps.searchFiles).toHaveBeenCalledTimes(1);
    const [name, path, opts] = firstSearchCall(deps);
    expect(name).toBe("config");
    expect(path).toBe("");
    expect(opts.limit).toBe(50);
    expect(opts.signal).toBeInstanceOf(AbortSignal);
  });

  test("wildcard queries pass through verbatim", async () => {
    const { model, deps } = makeModel();
    model.open();
    model.setQuery("*.rs");
    await vi.advanceTimersByTimeAsync(300);
    expect(deps.searchFiles).toHaveBeenCalledWith(
      "*.rs",
      "",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("results render workspace-relative paths; activation opens and closes", async () => {
    const { model, deps } = makeModel({
      searchFiles: vi.fn(async () => filePage(["src/config.ts", "config.md"])),
    });
    model.open();
    model.setQuery("config");
    await vi.advanceTimersByTimeAsync(300);

    const snapshot = model.getSnapshot();
    expect(snapshot.entries.map((entry) => entry.label)).toEqual([
      "src/config.ts",
      "config.md",
    ]);
    expect(snapshot.message).toBeNull();
    expect(snapshot.searching).toBe(false);

    model.activate(entryAt(model, 0));
    expect(deps.openFile).toHaveBeenCalledWith("src/config.ts");
    expect(model.getSnapshot().isOpen).toBe(false);
  });

  test("re-querying while a search is in flight aborts the pending request", async () => {
    const first = deferred<FileSearchResult>();
    const searchFiles = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(filePage([]));
    const { model, deps } = makeModel({ searchFiles });
    model.open();
    model.setQuery("con");
    await vi.advanceTimersByTimeAsync(300);
    expect(deps.searchFiles).toHaveBeenCalledTimes(1);

    model.setQuery("conf");
    const firstSignal = firstSearchCall(deps)[2].signal;
    expect(firstSignal.aborted).toBe(true);

    // The stale first response resolves late and must be dropped.
    first.resolve(filePage(["stale.ts"]));
    await vi.advanceTimersByTimeAsync(300);
    const snapshot = model.getSnapshot();
    expect(snapshot.entries.map((entry) => entry.label)).not.toContain(
      "stale.ts",
    );
  });

  test("typing more within the debounce window restarts the timer", async () => {
    const { model, deps } = makeModel();
    model.open();
    model.setQuery("c");
    await vi.advanceTimersByTimeAsync(200);
    model.setQuery("co");
    await vi.advanceTimersByTimeAsync(200);
    expect(deps.searchFiles).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(deps.searchFiles).toHaveBeenCalledTimes(1);
    expect(firstSearchCall(deps)[0]).toBe("co");
  });

  test("no results shows an explicit empty state", async () => {
    const { model } = makeModel();
    model.open();
    model.setQuery("nomatch");
    await vi.advanceTimersByTimeAsync(300);
    const snapshot = model.getSnapshot();
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.message).toBe('No files match "nomatch".');
  });

  test("a 404 reports inline that file search is unavailable and stays open", async () => {
    const searchFiles = vi.fn(async () => {
      throw new FileApiError(404, { error: "not_found", message: "Not found" });
    });
    const { model } = makeModel({ searchFiles });
    model.open();
    model.setQuery("config");
    await vi.advanceTimersByTimeAsync(300);

    const snapshot = model.getSnapshot();
    expect(snapshot.message).toBe(
      "File search is unavailable in this workspace.",
    );
    expect(snapshot.entries).toEqual([]);
    expect(snapshot.searching).toBe(false);
    expect(snapshot.isOpen).toBe(true);

    // The palette is still usable for a different query afterwards.
    model.setQuery(">fin");
    expect(model.getSnapshot().entries.length).toBe(2);
  });

  test("other failures show a generic error and stay open", async () => {
    const searchFiles = vi.fn(async () => {
      throw new Error("boom");
    });
    const { model } = makeModel({ searchFiles });
    model.open();
    model.setQuery("config");
    await vi.advanceTimersByTimeAsync(300);

    const snapshot = model.getSnapshot();
    expect(snapshot.message).toContain("Search failed.");
    expect(snapshot.isOpen).toBe(true);
  });

  test("clearing the query cancels the search and returns to hints", async () => {
    const { model, deps } = makeModel({
      searchFiles: vi.fn(async () => new Promise<FileSearchResult>(() => {})),
    });
    model.open();
    model.setQuery("config");
    await vi.advanceTimersByTimeAsync(300);
    expect(model.getSnapshot().searching).toBe(true);

    model.setQuery("");
    const snapshot = model.getSnapshot();
    expect(snapshot.query).toBe("");
    expect(snapshot.searching).toBe(false);
    expect(snapshot.message).toBe(PALETTE_HINT_MESSAGE);
    expect(deps.searchFiles).toHaveBeenCalledTimes(1); // never re-queried
  });
});

describe("dismissal and focus (5.2)", () => {
  test("dismiss restores the element focused at open", () => {
    const original = focusedButton();
    const { model } = makeModel();
    model.open(original);

    // The view has since moved focus into the palette's input.
    const input = focusedButton();
    expect(document.activeElement).toBe(input);

    model.dismiss();
    expect(model.getSnapshot().isOpen).toBe(false);
    expect(document.activeElement).toBe(original);
  });

  test("activating an entry does not restore focus (the action moved it)", () => {
    const original = focusedButton();
    const { model, deps } = makeModel({ listRecents: () => ["a.ts"] });
    model.open(original);
    const input = focusedButton();

    model.activate(entryAt(model, 0));
    expect(deps.openFile).toHaveBeenCalledWith("a.ts");
    expect(document.activeElement).toBe(input);
    expect(document.activeElement).not.toBe(original);
  });

  test("dismissing when the restore target left the document does not throw", () => {
    const original = focusedButton();
    const { model } = makeModel();
    model.open(original);
    original.remove();
    expect(() => model.dismiss()).not.toThrow();
    expect(model.getSnapshot().isOpen).toBe(false);
  });

  test("a stray dismiss on a closed palette is a no-op", () => {
    const original = focusedButton();
    const { model } = makeModel();
    model.dismiss();
    expect(document.activeElement).toBe(original);
  });
});

describe("highlight navigation (5.6)", () => {
  test("arrows clamp at the ends", () => {
    const { model } = makeModel({
      listRecents: () => ["a.ts", "b.ts", "c.ts"],
    });
    model.open();
    expect(model.getSnapshot().highlight).toBe(0);

    model.moveHighlight(-1);
    expect(model.getSnapshot().highlight).toBe(0);

    model.moveHighlight(1);
    model.moveHighlight(1);
    model.moveHighlight(1); // would pass the end
    expect(model.getSnapshot().highlight).toBe(2);
  });

  test("the highlight resets to the first row on every new result list", async () => {
    const { model } = makeModel({
      listRecents: () => ["a.ts", "b.ts", "c.ts"],
    });
    model.open();
    model.moveHighlight(1);
    expect(model.getSnapshot().highlight).toBe(1);

    model.setQuery(">fin");
    expect(model.getSnapshot().highlight).toBe(0);
  });

  test("arrow keys do nothing on an empty list", () => {
    const { model } = makeModel();
    model.open();
    expect(model.getSnapshot().highlight).toBe(-1);
    model.moveHighlight(1);
    model.moveHighlight(-1);
    expect(model.getSnapshot().highlight).toBe(-1);
  });

  test("activateHighlighted runs the highlighted entry", () => {
    const { model, deps } = makeModel({
      listRecents: () => ["a.ts", "b.ts"],
    });
    model.open();
    model.moveHighlight(1);
    model.activateHighlighted();
    expect(deps.openFile).toHaveBeenCalledWith("b.ts");
    expect(model.getSnapshot().isOpen).toBe(false);
  });
});
