import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  __resetSearchModeForTests,
  requestSearchMode,
} from "../../files/searchIntents";
import {
  __resetSearchScopeForTests,
  requestFolderSearch,
} from "../../files/searchScope";
import {
  type ContentSearchFile,
  type ContentSearchMatch,
  type ContentSearchOptions,
  type ContentSearchPage,
  FileApiError,
  type FileSearchResult,
  type ReplaceFileRequest,
  type ReplaceOptions,
  type ReplaceResult,
} from "../../utils/fileApi";
import { WorkspaceSearchModel } from "../WorkspaceSearchModel";

// Model unit tests for task 3.2: state transitions (mode, debounce, abort,
// pagination, expansion, selection, replace outcomes, intents) and the
// subscribe/getSnapshot contract. Fetchers are injected stubs, timers are
// faked — no real endpoints.

const match = (over: Partial<ContentSearchMatch> = {}): ContentSearchMatch => ({
  line: 1,
  column: 1,
  match: "foo",
  lineText: "foo bar",
  start: 0,
  end: 3,
  ...over,
});

const file = (over: Partial<ContentSearchFile> = {}): ContentSearchFile => ({
  path: "src/a.ts",
  etag: "e1",
  totalMatches: 1,
  truncated: false,
  matches: [match()],
  ...over,
});

const page = (over: Partial<ContentSearchPage> = {}): ContentSearchPage => ({
  files: [],
  complete: true,
  skippedBinary: 0,
  skippedLarge: 0,
  ...over,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const models: WorkspaceSearchModel[] = [];

function createModel() {
  const deps = {
    contentSearcher: vi.fn(
      async (
        _query: string,
        _opts?: ContentSearchOptions,
      ): Promise<ContentSearchPage> => page(),
    ),
    replacer: vi.fn(
      async (
        _files: ReplaceFileRequest[],
        _opts?: ReplaceOptions,
      ): Promise<ReplaceResult> => ({ results: [] }),
    ),
    filenameSearcher: vi.fn(
      async (_name: string, _path?: string): Promise<FileSearchResult> => ({
        files: [],
        complete: true,
      }),
    ),
  };
  const model = new WorkspaceSearchModel(deps);
  models.push(model);
  return { model, deps };
}

/** Run the debounce and flush the request promise chain. */
async function search(ms = 300): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
}

beforeEach(() => {
  vi.useFakeTimers();
  __resetSearchModeForTests();
  __resetSearchScopeForTests();
});

afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
  __resetSearchModeForTests();
  __resetSearchScopeForTests();
  vi.useRealTimers();
});

describe("defaults and subscription contract", () => {
  test("starts in content mode, idle, with empty results", () => {
    const { model } = createModel();
    const snapshot = model.getSnapshot();
    expect(snapshot.mode).toBe("content");
    expect(snapshot.contentStatus).toBe("idle");
    expect(snapshot.contentGroups).toEqual([]);
    expect(snapshot.replaceExpanded).toBe(false);
    expect(snapshot.focusRequested).toBe(false);
    expect(snapshot.filename).toMatchObject({ name: "", scope: "" });
  });

  test("subscribers are notified per change; the snapshot is a cached reference", () => {
    const { model } = createModel();
    const listener = vi.fn();
    const unsubscribe = model.subscribe(listener);
    const before = model.getSnapshot();
    model.setContentQuery("foo");
    expect(listener).toHaveBeenCalled();
    expect(model.getSnapshot()).not.toBe(before);
    expect(model.getSnapshot()).toBe(model.getSnapshot());
    unsubscribe();
    const calls = listener.mock.calls.length;
    model.setContentQuery("bar");
    expect(listener).toHaveBeenCalledTimes(calls);
  });
});

describe("mode switching carries the query (spec: mode changes preserve it)", () => {
  test("content query moves into the filename field and fires there", async () => {
    const { model, deps } = createModel();
    model.setContentQuery("kept");
    await search();

    model.setMode("filename");
    expect(model.getSnapshot().filename.name).toBe("kept");
    expect(model.getSnapshot().contentQuery).toBe("kept");
    expect(deps.filenameSearcher).not.toHaveBeenCalled();

    await search();
    expect(deps.filenameSearcher).toHaveBeenCalledWith(
      "kept",
      "",
      expect.objectContaining({ limit: 50 }),
    );
    expect(model.getSnapshot().filename.name).toBe("kept");
  });

  test("filename query moves into the content field and fires there", async () => {
    const { model, deps } = createModel();
    model.setMode("filename");
    model.setFilenameName("kept");
    await search();
    expect(model.getSnapshot().contentQuery).toBe("");

    model.setMode("content");
    expect(model.getSnapshot().contentQuery).toBe("kept");
    expect(model.getSnapshot().filename.name).toBe("kept");

    await search();
    expect(deps.contentSearcher).toHaveBeenCalledWith(
      "kept",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("a blank query never overwrites the other mode's query", async () => {
    const { model, deps } = createModel();
    model.setFilenameName("typed before");
    model.setMode("content"); // content query is blank: nothing happens
    await search();
    model.setFilenameName(""); // left blank after the switch
    model.setMode("filename"); // now blank itself: no carry either
    await search();

    expect(model.getSnapshot().filename.name).toBe("");
    expect(deps.contentSearcher).not.toHaveBeenCalled();
  });

  test("refreshFilenameSearch re-issues the current filename request", async () => {
    const { model, deps } = createModel();
    model.setMode("filename");
    model.setFilenameName("tool");
    await search();
    expect(deps.filenameSearcher).toHaveBeenCalledTimes(1);

    model.refreshFilenameSearch();
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.filenameSearcher).toHaveBeenCalledTimes(2);
    expect(deps.filenameSearcher).toHaveBeenLastCalledWith(
      "tool",
      "",
      expect.objectContaining({ limit: 50 }),
    );
  });
});

describe("content query lifecycle", () => {
  test("queries debounce 300ms and carry the page limit", async () => {
    const { model, deps } = createModel();
    model.setContentQuery("foo");
    expect(deps.contentSearcher).not.toHaveBeenCalled();
    await search(299);
    expect(deps.contentSearcher).not.toHaveBeenCalled();
    await search(1);
    expect(deps.contentSearcher).toHaveBeenCalledTimes(1);
    expect(deps.contentSearcher).toHaveBeenCalledWith(
      "foo",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("an empty query issues no request, clears results, and rests idle", async () => {
    const { model, deps } = createModel();
    model.setContentQuery("foo");
    model.setContentQuery("");
    await search();
    expect(deps.contentSearcher).not.toHaveBeenCalled();
    expect(model.getSnapshot().contentStatus).toBe("idle");
    expect(model.getSnapshot().contentGroups).toEqual([]);

    model.setContentQuery("foo");
    await search();
    deps.contentSearcher.mockResolvedValue(page({ files: [file()] }));
    model.setContentQuery("bar");
    await search();
    expect(model.getSnapshot().contentGroups).toHaveLength(1);
    model.setContentQuery("");
    expect(model.getSnapshot().contentStatus).toBe("idle");
    expect(model.getSnapshot().contentGroups).toEqual([]);
  });

  test("a re-query aborts the in-flight request", async () => {
    const { model, deps } = createModel();
    const signals: AbortSignal[] = [];
    deps.contentSearcher.mockImplementation(
      async (_query: string, opts?: ContentSearchOptions) => {
        if (opts?.signal) signals.push(opts.signal);
        return page();
      },
    );
    model.setContentQuery("a");
    await search();
    model.setContentQuery("ab");
    await search();
    expect(deps.contentSearcher).toHaveBeenCalledTimes(2);
    expect(signals).toHaveLength(2);
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
  });

  test("a stale response cannot overwrite a newer one", async () => {
    const { model, deps } = createModel();
    const first = deferred<ContentSearchPage>();
    const second = deferred<ContentSearchPage>();
    deps.contentSearcher
      .mockImplementationOnce(async () => first.promise)
      .mockImplementationOnce(async () => second.promise);
    model.setContentQuery("one");
    await search();
    model.setContentQuery("two");
    await search();
    second.resolve(page({ files: [file({ path: "src/new.ts" })] }));
    await vi.runAllTimersAsync();
    expect(model.getSnapshot().contentGroups.map((g) => g.path)).toEqual([
      "src/new.ts",
    ]);
    first.resolve(page({ files: [file({ path: "src/old.ts" })] }));
    await vi.runAllTimersAsync();
    expect(model.getSnapshot().contentGroups.map((g) => g.path)).toEqual([
      "src/new.ts",
    ]);
  });

  test("results map to expanded, all-selected groups with skip counters", async () => {
    const { model, deps } = createModel();
    deps.contentSearcher.mockResolvedValue(
      page({
        files: [
          file({
            path: "src/a.ts",
            totalMatches: 5,
            truncated: true,
            matches: [match({ line: 3 }), match({ line: 7, column: 4 })],
          }),
        ],
        skippedBinary: 2,
        skippedLarge: 1,
      }),
    );
    model.setContentQuery("foo");
    await search();
    const snapshot = model.getSnapshot();
    expect(snapshot.contentStatus).toBe("ready");
    expect(snapshot.contentGroups).toHaveLength(1);
    const [group] = snapshot.contentGroups;
    expect(group).toMatchObject({
      path: "src/a.ts",
      totalMatches: 5,
      truncated: true,
      expanded: true,
      selected: [0, 1],
    });
    expect(snapshot.skippedBinary).toBe(2);
    expect(snapshot.skippedLarge).toBe(1);
  });

  test("a 404 maps to unavailable; a 400 keeps results and shows the message", async () => {
    const { model, deps } = createModel();
    deps.contentSearcher.mockRejectedValue(
      new FileApiError(404, { error: "not_found", message: "nope" }),
    );
    model.setContentQuery("foo");
    await search();
    expect(model.getSnapshot().contentStatus).toBe("unavailable");

    deps.contentSearcher.mockResolvedValueOnce(page({ files: [file()] }));
    model.setContentQuery("foo.");
    await search();
    expect(model.getSnapshot().contentGroups).toHaveLength(1);

    deps.contentSearcher.mockRejectedValue(
      new FileApiError(400, {
        error: "bad_request",
        message: "Invalid regular expression",
      }),
    );
    model.setContentQuery("foo(");
    await search();
    const snapshot = model.getSnapshot();
    expect(snapshot.contentStatus).toBe("error");
    expect(snapshot.contentError).toBe("Invalid regular expression");
    expect(snapshot.contentGroups).toHaveLength(1);
  });

  test("toggle and pattern changes re-query with the new interpretation", async () => {
    const { model, deps } = createModel();
    model.setContentQuery("foo");
    await search();
    model.toggleRegex();
    await search();
    expect(deps.contentSearcher).toHaveBeenLastCalledWith(
      "foo",
      expect.objectContaining({ regex: true }),
    );
    model.setContentInclude("src/**");
    model.setContentExclude("vendor");
    await search();
    expect(deps.contentSearcher).toHaveBeenLastCalledWith(
      "foo",
      expect.objectContaining({ include: "src/**", exclude: "vendor" }),
    );
  });

  test("load more appends groups and accumulates skipped counts", async () => {
    const { model, deps } = createModel();
    deps.contentSearcher
      .mockImplementationOnce(async () =>
        page({
          files: [file({ path: "src/a.ts" })],
          complete: false,
          nextCursor: "c1",
          skippedBinary: 2,
        }),
      )
      .mockImplementationOnce(async () =>
        page({ files: [file({ path: "src/b.ts" })], skippedBinary: 1 }),
      );
    model.setContentQuery("foo");
    await search();
    expect(model.getSnapshot().contentNextCursor).toBe("c1");
    model.loadMoreContent();
    await vi.runAllTimersAsync();
    const snapshot = model.getSnapshot();
    expect(snapshot.contentGroups.map((group) => group.path)).toEqual([
      "src/a.ts",
      "src/b.ts",
    ]);
    expect(snapshot.contentNextCursor).toBeUndefined();
    expect(snapshot.contentComplete).toBe(true);
    expect(snapshot.skippedBinary).toBe(3);
    expect(deps.contentSearcher).toHaveBeenLastCalledWith(
      "foo",
      expect.objectContaining({ cursor: "c1" }),
    );
  });
});

describe("groups, selection, and replace", () => {
  async function searched(
    model: WorkspaceSearchModel,
    deps: ReturnType<typeof createModel>["deps"],
  ) {
    deps.contentSearcher.mockResolvedValue(
      page({
        files: [
          file({
            path: "src/a.ts",
            matches: [
              match({ line: 1, start: 0, end: 3 }),
              match({ line: 4, start: 20, end: 23 }),
            ],
            totalMatches: 2,
          }),
          file({ path: "src/b.ts", etag: "e2" }),
        ],
      }),
    );
    model.setContentQuery("foo");
    await search();
  }

  test("groups collapse and expand", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    model.toggleGroup("src/a.ts");
    expect(model.getSnapshot().contentGroups[0].expanded).toBe(false);
    expect(model.getSnapshot().contentGroups[1].expanded).toBe(true);
    model.toggleGroup("src/a.ts");
    expect(model.getSnapshot().contentGroups[0].expanded).toBe(true);
  });

  test("selection toggles per match and per file", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    model.toggleMatchSelected("src/a.ts", 1);
    expect(model.getSnapshot().contentGroups[0].selected).toEqual([0]);
    model.toggleGroupSelected("src/a.ts");
    expect(model.getSnapshot().contentGroups[0].selected).toEqual([0, 1]);
    model.toggleGroupSelected("src/a.ts");
    expect(model.getSnapshot().contentGroups[0].selected).toEqual([]);
  });

  test("replace-in-file sends only that file's selected edits with query context", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    model.toggleMatchSelected("src/a.ts", 1);
    model.setReplaceExpanded(true);
    model.setReplaceText("bar");
    model.replaceInFile("src/a.ts");
    await vi.runAllTimersAsync();
    expect(deps.replacer).toHaveBeenCalledTimes(1);
    expect(deps.replacer).toHaveBeenCalledWith(
      [
        {
          path: "src/a.ts",
          etag: "e1",
          edits: [{ start: 0, end: 3, replacement: "bar" }],
        },
      ],
      expect.objectContaining({ query: "foo", regex: false }),
    );
  });

  test("replaced, conflict, and error outcomes land on their groups", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    deps.replacer.mockResolvedValue({
      results: [
        { path: "src/a.ts", status: "replaced", etag: "e1b" },
        { path: "src/b.ts", status: "conflict" },
      ],
    });
    model.replaceAll();
    await vi.runAllTimersAsync();
    const [a, b] = model.getSnapshot().contentGroups;
    expect(a.outcome).toEqual({ status: "replaced", count: 2 });
    expect(a.selected).toEqual([]);
    expect(b.outcome).toEqual({ status: "conflict" });

    // Outcome-carrying groups are dropped from further replacement: the
    // conflicted file must refresh (re-query) before any retry.
    deps.replacer.mockClear();
    model.replaceAll();
    await vi.runAllTimersAsync();
    expect(deps.replacer).not.toHaveBeenCalled();
  });

  test("an error outcome keeps the group and shows the message", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    deps.replacer.mockResolvedValue({
      results: [
        {
          path: "src/a.ts",
          status: "error",
          code: "io",
          message: "disk error",
        },
      ],
    });
    model.replaceInFile("src/a.ts");
    await vi.runAllTimersAsync();
    const group = model.getSnapshot().contentGroups[0];
    expect(group.outcome).toEqual({ status: "error", message: "disk error" });
    expect(group.matches).toHaveLength(2);
  });

  test("a rejected replace request marks the targeted groups without losing results", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    deps.replacer.mockRejectedValue(new Error("network down"));
    model.replaceAll();
    await vi.runAllTimersAsync();
    const snapshot = model.getSnapshot();
    expect(snapshot.contentGroups[0].outcome).toEqual({
      status: "error",
      message: "network down",
    });
    expect(snapshot.contentGroups[0].matches).toHaveLength(2);
    expect(snapshot.replaceRunning).toBe(false);
  });

  test("conflict refresh re-runs the current search", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    deps.replacer.mockResolvedValue({
      results: [{ path: "src/a.ts", status: "conflict" }],
    });
    model.replaceInFile("src/a.ts");
    await vi.runAllTimersAsync();
    expect(deps.contentSearcher).toHaveBeenCalledTimes(1);
    model.refreshContentSearch();
    await vi.runAllTimersAsync();
    expect(deps.contentSearcher).toHaveBeenCalledTimes(2);
  });

  test("a new search collapses replace and resets selection and outcomes", async () => {
    const { model, deps } = createModel();
    await searched(model, deps);
    model.setReplaceExpanded(true);
    model.toggleMatchSelected("src/a.ts", 0);
    deps.contentSearcher.mockResolvedValue(page({ files: [file()] }));
    model.setContentQuery("new");
    await search();
    const snapshot = model.getSnapshot();
    expect(snapshot.replaceExpanded).toBe(false);
    expect(snapshot.contentGroups[0].outcome).toBeUndefined();
    expect(snapshot.contentGroups[0].selected).toEqual([0]);
  });
});

describe("intent seams and focus", () => {
  test("a pending mode is consumed on construction; later requests switch live", () => {
    requestSearchMode("filename");
    const { model } = createModel();
    expect(model.getSnapshot().mode).toBe("filename");
    requestSearchMode("content");
    expect(model.getSnapshot().mode).toBe("content");
    requestSearchMode("filename");
    expect(model.getSnapshot().mode).toBe("filename");
  });

  test("a folder scope intent switches to filename mode with the scope prefilled", () => {
    requestFolderSearch("src/app");
    const { model } = createModel();
    const snapshot = model.getSnapshot();
    expect(snapshot.mode).toBe("filename");
    expect(snapshot.filename.scope).toBe("src/app");
    expect(snapshot.focusRequested).toBe(true);
  });

  test("the focus request flag is set and cleared by the view", () => {
    const { model } = createModel();
    model.requestQueryFocus();
    expect(model.getSnapshot().focusRequested).toBe(true);
    model.clearFocusRequest();
    expect(model.getSnapshot().focusRequested).toBe(false);
  });

  test("dispose unsubscribes the seams and cancels the pending search", async () => {
    const { model, deps } = createModel();
    model.setContentQuery("foo");
    model.dispose();
    await search();
    expect(deps.contentSearcher).not.toHaveBeenCalled();
    requestSearchMode("filename");
    expect(model.getSnapshot().mode).toBe("content");
  });
});

describe("filename mode", () => {
  test("debounced name searches run from the workspace root", async () => {
    const { model, deps } = createModel();
    model.setFilenameName("tool");
    expect(deps.filenameSearcher).not.toHaveBeenCalled();
    await search();
    expect(deps.filenameSearcher).toHaveBeenCalledWith(
      "tool",
      "",
      expect.objectContaining({ limit: 50 }),
    );
  });

  test("an invalid folder scope is rejected without a request", async () => {
    const { model, deps } = createModel();
    model.setFilenameName("tool");
    model.setFilenameScope("../elsewhere");
    await search();
    expect(deps.filenameSearcher).not.toHaveBeenCalled();
    expect(model.getSnapshot().filename.error).toBe("Invalid folder scope");
  });

  test("a 404 surfaces the unavailable message; empty names clear results", async () => {
    const { model, deps } = createModel();
    deps.filenameSearcher.mockRejectedValue(
      new FileApiError(404, { error: "not_found", message: "nope" }),
    );
    model.setFilenameName("tool");
    await search();
    expect(model.getSnapshot().filename.error).toBe("Search unavailable");

    deps.filenameSearcher.mockResolvedValueOnce({
      files: [
        {
          name: "tool.ts",
          path: "src/tool.ts",
          type: "file",
          mtime: "",
        },
      ],
      complete: true,
    });
    model.setFilenameName("tool!");
    await search();
    expect(model.getSnapshot().filename.results).toHaveLength(1);
    model.setFilenameName("");
    expect(model.getSnapshot().filename.results).toEqual([]);
    expect(model.getSnapshot().filename.error).toBe("");
  });
});
