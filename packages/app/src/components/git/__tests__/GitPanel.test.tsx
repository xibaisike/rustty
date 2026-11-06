import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  getSurfaceZonesState,
  resetSurfaceZonesStoreForTests,
  tabsOfSurface,
} from "../../../dock/controller/SurfaceZonesController";
import {
  getSidebarPanels,
  registerSidebarPanel,
  resetSidebarRegistry,
} from "../../../dock/surface/SidebarRegistry";
import { DIFF_SURFACE_ID } from "../../../dock/surface/surfaceInstances";
import {
  fetchCommitFiles,
  fetchCommits,
  GitApiError,
} from "../../../utils/gitApi";

// Commits and commit files are the view's lazy history fetches; everything
// else in gitApi (notably fetchStashDetail) keeps its real implementation
// against the global fetch spy.
vi.mock("../../../utils/gitApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../utils/gitApi")>();
  return {
    ...actual,
    fetchCommits: vi.fn(),
    fetchCommitFiles: vi.fn(),
  };
});

import {
  decodeGitDiffTarget,
  encodeGitDiffTarget,
  GitPanelView,
  isGitWatchEvent,
} from "../GitPanel";
import type { GitQuerySnapshot } from "../GitQueryStore";
import { registerGitPanel } from "../registerGitPanel";

const context = { sessionId: "session", cwd: "/workspace/repo" };
const ready: Extract<GitQuerySnapshot, { status: "ready" }> = {
  status: "ready",
  refreshing: false,
  error: null,
  refreshError: null,
  data: {
    context: { state: "ready", repository: "repo", head: "main" },
    changes: {
      clean: false,
      truncated: false,
      entries: [
        { path: "src/a.ts", oldPath: null, states: ["staged", "unstaged"] },
        { path: "new.txt", oldPath: null, states: ["untracked"] },
      ],
    },
    branches: {
      truncated: false,
      branches: [
        {
          name: "main",
          remote: false,
          current: true,
          commit: "1234567890",
          reachableCommits: 4,
          ahead: null,
          behind: null,
        },
      ],
    },
    stashes: { entries: [], truncated: false },
    tags: { tags: [], truncated: false },
  },
};

function renderView(
  snapshot: GitQuerySnapshot = ready,
  props?: Partial<React.ComponentProps<typeof GitPanelView>>,
) {
  return render(
    <GitPanelView
      snapshot={snapshot}
      requestContext={context}
      watchAvailable
      onRefresh={vi.fn()}
      onStash={vi.fn().mockResolvedValue(undefined)}
      onBranch={vi.fn().mockResolvedValue(undefined)}
      onChanges={vi.fn().mockResolvedValue(undefined)}
      {...props}
    />,
  );
}

/**
 * The root of one always-mounted section: sections carry their id as a data
 * attribute and no role of their own, so tests scope into them through it.
 */
function section(id: "changes" | "branches" | "stashes" | "tags"): HTMLElement {
  const root = document.querySelector<HTMLElement>(`[data-section-id="${id}"]`);
  if (!root) throw new Error(`section ${id} missing`);
  return root;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
});

describe("Git panel registration", () => {
  test("registers one accessible Git panel in order", () => {
    registerSidebarPanel({
      id: "files",
      label: "Files",
      icon: null,
      content: () => null,
    });
    registerGitPanel();
    registerGitPanel();
    expect(getSidebarPanels().map((panel) => panel.id)).toEqual([
      "files",
      "git",
    ]);
    expect(getSidebarPanels()[1].label).toBe("Git");
  });
});

describe("Git panel states and navigation", () => {
  test.each([
    [
      {
        status: "unavailable",
        data: null,
        refreshing: false,
        error: null,
        refreshError: null,
      },
      "Select an active session",
    ],
    [
      {
        status: "loading",
        data: null,
        refreshing: false,
        error: null,
        refreshError: null,
      },
      "Loading Git data",
    ],
    [
      {
        status: "notARepository",
        data: null,
        refreshing: false,
        error: null,
        refreshError: null,
      },
      "no Git repository yet",
    ],
    [
      {
        status: "error",
        data: null,
        refreshing: false,
        error: new Error("broken"),
        refreshError: null,
      },
      "broken",
    ],
  ] as const)("renders the explicit %s state", (snapshot, message) => {
    renderView(snapshot as GitQuerySnapshot);
    expect(screen.getByText(new RegExp(message))).toBeTruthy();
  });

  test("mounts the four collapsible sections with clean and empty states", () => {
    renderView({
      ...ready,
      data: {
        ...ready.data,
        changes: { entries: [], clean: true, truncated: false },
      },
    });
    // The tab switcher is gone: no tab roles survive the section migration.
    expect(screen.queryByRole("tab")).toBeNull();
    expect(screen.queryByRole("tablist")).toBeNull();
    const panel = screen.getByRole("region", { name: "Git" });
    expect(panel.getAttribute("data-slot")).toBe("sectioned-panel");
    const header = within(panel).getByRole("heading", { level: 2 });
    expect(header.textContent).toContain("repo");
    expect(header.textContent).toContain("main");
    // One refresh control lives in the panel header, next to the kit's own
    // show/hide views menu.
    expect(
      within(panel).getAllByRole("button", { name: "Refresh Git" }),
    ).toHaveLength(1);
    expect(
      within(panel).getByRole("button", { name: "Show or hide views" }),
    ).toBeTruthy();
    // Every section is mounted and expanded; trigger names carry their count
    // badges, so they are matched by prefix.
    const triggers = [/^Changes/, /^Branches/, /^Stashes/, /^Tags/].map(
      (name) => screen.getByRole("button", { name }),
    );
    for (const trigger of triggers) {
      expect(trigger.getAttribute("aria-expanded")).toBe("true");
    }
    for (const id of ["changes", "branches", "stashes", "tags"] as const) {
      expect(section(id)).toBeTruthy();
    }
    expect(
      within(section("changes")).getByText("Working tree clean"),
    ).toBeTruthy();
    expect(screen.getByText("No stashes.")).toBeTruthy();
    expect(screen.getByText("No tags.")).toBeTruthy();
    // The Branches section badge counts the fixture's one branch.
    expect(triggers[1].textContent).toContain("1");
    // A trigger click collapses its section body; the section root stays.
    fireEvent.click(triggers[1]);
    expect(triggers[1].getAttribute("aria-expanded")).toBe("false");
    expect(section("branches")).toBeTruthy();
    fireEvent.click(triggers[1]);
    expect(triggers[1].getAttribute("aria-expanded")).toBe("true");
  });

  test("grouped tree rows select the change and stay read-only", () => {
    renderView();
    const rows = screen.getAllByRole("treeitem", { name: /a\.ts/ });
    expect(rows.length).toBeGreaterThan(0);
    // ttyd's git service is read-only for history: the rows offer no
    // stage/unstage/discard affordances (design D9).
    expect(screen.queryByRole("button", { name: "Stage" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    fireEvent.click(rows[0]);
    expect(rows[0].getAttribute("aria-selected")).toBe("true");
  });

  test("renders detached HEAD without a current-branch marker", () => {
    renderView({
      ...ready,
      data: {
        ...ready.data,
        context: { ...ready.data.context, head: null },
      },
    });
    expect(within(section("branches")).getByText("Detached HEAD")).toBeTruthy();
    // A detached repository has no head branch, so nothing wears the
    // persistent current marker (even when a row is flagged current).
    expect(screen.queryByText("Current")).toBeNull();
  });

  test("keeps manual refresh and valid data when watcher and refresh fail", () => {
    const refresh = vi.fn();
    renderView(
      { ...ready, refreshError: new Error("refresh failed") },
      { watchAvailable: false, onRefresh: refresh },
    );
    expect(screen.getByText(/Live updates unavailable/)).toBeTruthy();
    expect(screen.getByText(/Refresh failed: refresh failed/)).toBeTruthy();
    expect(screen.getAllByText("a.ts").length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole("button", { name: "Refresh Git" }));
    expect(refresh).toHaveBeenCalledTimes(1);
  });
});

describe("stash operations and watcher events", () => {
  test("shows newest stash files and only supported entry operations", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "stash@{0}",
          files: [
            {
              oldPath: "old.txt",
              newPath: "new.txt",
              availability: "text",
              hunks: [],
              truncated: false,
            },
          ],
          truncated: false,
        }),
      ),
    );
    renderView({
      ...ready,
      data: {
        ...ready.data,
        stashes: {
          entries: [
            { id: "stash@{0}", message: "newest", createdAt: "now" },
            { id: "stash@{1}", message: "older", createdAt: null },
          ],
          truncated: false,
        },
      },
    });
    const stashes = section("stashes");
    const entries = within(stashes).getAllByRole("button", {
      name: /newest|older/,
    });
    expect(entries[0].textContent).toContain("newest");
    fireEvent.click(entries[0]);
    // The stash's files ride the kit's changes panel: tree rows, read-only
    // like the rest of the surface (no stage/discard affordances). The main
    // working-tree tree is mounted too now, so scope to the stash section.
    await waitFor(() =>
      expect(
        within(stashes).getByRole("treeitem", { name: /new\.txt/ }),
      ).toBeTruthy(),
    );
    expect(within(stashes).queryByRole("button", { name: "Stage" })).toBeNull();
    expect(
      within(stashes).queryByRole("button", { name: "Discard" }),
    ).toBeNull();
    expect(within(stashes).getByRole("button", { name: "apply" })).toBeTruthy();
    expect(within(stashes).getByRole("button", { name: "pop" })).toBeTruthy();
    expect(within(stashes).getByRole("button", { name: "drop" })).toBeTruthy();
  });

  test("shows supported commands and a capability error", async () => {
    const onStash = vi.fn().mockRejectedValue(
      new GitApiError(503, {
        error: "capability_unavailable",
        message: "git missing",
      }),
    );
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          stashes: {
            entries: [{ id: "stash@{0}", message: "work", createdAt: null }],
            truncated: false,
          },
        },
      },
      { onStash },
    );
    const stashes = section("stashes");
    expect(
      within(stashes).getByRole("button", { name: /Stash changes/ }),
    ).toBeTruthy();
    const stashChanges = within(stashes).getByRole("button", {
      name: /Stash changes/,
    });
    expect(
      stashChanges.closest('[data-slot="sectioned-panel-section-actions"]'),
    ).not.toBeNull();
    fireEvent.click(stashChanges);
    await waitFor(() =>
      expect(
        within(stashes).getByText(/Stash capability unavailable/),
      ).toBeTruthy(),
    );
    expect(
      screen.queryByRole("button", { name: /commit|push|pull/i }),
    ).toBeNull();
  });

  test("treats bounded workspace events as invalidation hints", () => {
    for (const kind of [
      "create",
      "modify",
      "delete",
      "rename",
      "resync-required",
      "error",
    ] as const) {
      expect(isGitWatchEvent({ kind, path: "repo/file" })).toBe(true);
    }
  });
});

describe("diff-target codec", () => {
  test("round-trips commit fields and still decodes targets without them", () => {
    const commitTarget = {
      sessionId: "s1",
      cwd: "/repo",
      path: "src/a.ts",
      oldPath: "src/b.ts",
      source: "commit" as const,
      commitId: "cafe1234",
    };
    expect(decodeGitDiffTarget(encodeGitDiffTarget(commitTarget))).toEqual(
      commitTarget,
    );
    const legacy = encodeURIComponent(
      JSON.stringify({
        sessionId: "s1",
        cwd: "/repo",
        path: "src/a.ts",
        source: "stash",
        stashId: "stash@{0}",
      }),
    );
    expect(decodeGitDiffTarget(legacy)).toEqual({
      sessionId: "s1",
      cwd: "/repo",
      path: "src/a.ts",
      source: "stash",
      stashId: "stash@{0}",
    });
  });
});

describe("branch history tree and tags", () => {
  const branches = [
    {
      name: "main",
      remote: false,
      current: true,
      commit: "aaaaaaaaaaaa",
      ahead: 0,
      behind: 0,
      reachableCommits: 12,
    },
    {
      name: "feature",
      remote: false,
      current: false,
      commit: "bbbbbbbbbbbb",
      ahead: null,
      behind: null,
      reachableCommits: null,
    },
    {
      name: "origin/main",
      remote: true,
      current: false,
      commit: "aaaaaaaaaaaa",
      ahead: null,
      behind: null,
      reachableCommits: 10,
    },
  ];
  const tagsSnapshot = {
    truncated: false,
    tags: [
      {
        name: "v1.0",
        commit: "aaaaaaaaaaaa",
        message: "First stable release",
      },
    ],
  };
  const pageOne = {
    truncated: true,
    commits: [
      {
        id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        summary: "Second commit",
        author: "Ada",
        committedAt: "2026-01-02T00:00:00.000Z",
      },
    ],
  };
  const pageTwo = {
    truncated: false,
    commits: [
      {
        id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        summary: "Second commit",
        author: "Ada",
        committedAt: "2026-01-02T00:00:00.000Z",
      },
      {
        id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
        summary: "Root commit",
        author: "Ada",
        committedAt: "2026-01-01T00:00:00.000Z",
      },
    ],
  };
  const commitFilesResponse = {
    truncated: false,
    files: [{ path: "src/app.ts", oldPath: null, status: "M" as const }],
  };
  const historyView = () =>
    renderView({
      ...ready,
      data: {
        ...ready.data,
        branches: { truncated: false, branches },
        tags: tagsSnapshot,
      },
    });
  const refButton = (name: string, list: "Branches" | "Tags" = "Branches") => {
    // Branch and tag names are exact-matched inside one ref list; both lists
    // are mounted at once now, so the caller names the one it means.
    const region = screen.getByRole("list", { name: list });
    const label = within(region).getByText(name);
    const button = label.closest("button");
    if (!button) throw new Error(`row for ${name} missing`);
    return button;
  };

  beforeEach(() => {
    vi.mocked(fetchCommits).mockReset();
    vi.mocked(fetchCommitFiles).mockReset();
    resetSurfaceZonesStoreForTests();
  });

  test("the current branch wears a persistent marker that never collapses into row selection", async () => {
    vi.mocked(fetchCommits).mockResolvedValue({ ...pageOne });
    historyView();
    const mainRow = refButton("main");
    expect(mainRow.textContent).toContain("Current");
    expect(screen.queryByText("Current")).not.toBeNull();
    // Expand another row: nothing takes selection, and main keeps its marker.
    fireEvent.click(refButton("feature"));
    await waitFor(() => expect(screen.getByText(/Second commit/)).toBeTruthy());
    expect(screen.queryByText("Current")).not.toBeNull();
    // Selection moves nowhere: inside the tree, nothing is aria-selected.
    expect(
      screen
        .getByRole("list", { name: "Branches" })
        .querySelectorAll('[aria-selected="true"]'),
    ).toHaveLength(0);
  });

  test("groups branches under Local and Remote with toggling accordion rows", async () => {
    vi.mocked(fetchCommits).mockResolvedValue({ ...pageOne, truncated: false });
    historyView();
    const region = screen.getByRole("list", { name: "Branches" });
    expect(within(region).getByRole("heading", { name: "Local" })).toBeTruthy();
    expect(
      within(region).getByRole("heading", { name: "Remote" }),
    ).toBeTruthy();
    const feature = refButton("feature");
    expect(feature.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(feature);
    await waitFor(() =>
      expect(feature.getAttribute("aria-expanded")).toBe("true"),
    );
    expect(fetchCommits).toHaveBeenCalledWith(
      expect.anything(),
      { ref: "feature", limit: 40, cursor: undefined },
      expect.any(AbortSignal),
    );
    fireEvent.click(feature);
    expect(feature.getAttribute("aria-expanded")).toBe("false");
  });

  test("pages commits with Load more, dedupes resumed pages, and hides the control when done", async () => {
    vi.mocked(fetchCommits)
      .mockResolvedValueOnce({ ...pageOne })
      .mockResolvedValueOnce({ ...pageTwo });
    historyView();
    fireEvent.click(refButton("main"));
    const loadMore = await waitFor(() =>
      screen.getByRole("button", { name: "Load more" }),
    );
    fireEvent.click(loadMore);
    await waitFor(() => expect(screen.getByText(/Root commit/)).toBeTruthy());
    expect(vi.mocked(fetchCommits).mock.calls[1]?.[1]).toMatchObject({
      cursor: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
    // The resumed page re-announced the cursor commit: it renders once.
    expect(
      screen.getAllByRole("button", { name: /Second commit/ }),
    ).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  test("lists a commit's changed files lazily and opens a commit diff per row", async () => {
    vi.mocked(fetchCommits).mockResolvedValue({ ...pageOne, truncated: false });
    vi.mocked(fetchCommitFiles).mockResolvedValue({ ...commitFilesResponse });
    historyView();
    fireEvent.click(refButton("main"));
    fireEvent.click(await waitFor(() => refButton("Second commit")));
    await waitFor(() =>
      expect(screen.getByRole("treeitem", { name: /app\.ts/ })).toBeTruthy(),
    );
    expect(fetchCommitFiles).toHaveBeenCalledWith(
      expect.anything(),
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    fireEvent.click(screen.getByRole("treeitem", { name: /app\.ts/ }));
    // The zones store re-hydrates, so unrelated diff instances linger (the
    // change-row one); matching the click is the commit-target instance.
    const commitTargets = tabsOfSurface(getSurfaceZonesState(), DIFF_SURFACE_ID)
      .map((tab) => decodeGitDiffTarget(tab.id))
      .filter((target) => target?.source === "commit");
    expect(commitTargets).toHaveLength(1);
    expect(commitTargets[0]).toMatchObject({
      path: "src/app.ts",
      source: "commit",
      commitId: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    });
  });

  test("shows the tags section populated and empty", () => {
    historyView();
    const tags = screen.getByRole("list", { name: "Tags" });
    expect(within(tags).getByText("v1.0")).toBeTruthy();
    expect(within(tags).getByText("First stable release")).toBeTruthy();
    expect(within(tags).getByText("aaaaaaaa")).toBeTruthy();
    cleanup();
    renderView(); // the default fixture carries no tags
    expect(screen.getByText("No tags.")).toBeTruthy();
  });

  test("expanding a tag shows its list of commits", async () => {
    vi.mocked(fetchCommits).mockResolvedValue({ ...pageOne, truncated: false });
    historyView();
    fireEvent.click(refButton("v1.0", "Tags"));
    await waitFor(() => expect(screen.getByText(/Second commit/)).toBeTruthy());
    expect(fetchCommits).toHaveBeenCalledWith(
      expect.anything(),
      { ref: "v1.0", limit: 40, cursor: undefined },
      expect.any(AbortSignal),
    );
  });

  test("section headers own view actions and the panel header keeps refresh", () => {
    const refresh = vi.fn();
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          branches: { truncated: false, branches },
        },
      },
      { onRefresh: refresh },
    );
    // Exactly one refresh control: the per-view ones are gone, and the
    // header keeps the only one.
    const panel = screen.getByRole("region", { name: "Git" });
    const refreshButtons = within(panel).getAllByRole("button", {
      name: "Refresh Git",
    });
    expect(refreshButtons).toHaveLength(1);
    expect(
      refreshButtons[0].closest('[data-slot="sectioned-panel-header"]'),
    ).not.toBeNull();
    fireEvent.click(refreshButtons[0]);
    expect(refresh).toHaveBeenCalledTimes(1);
    const newBranch = within(section("branches")).getByRole("button", {
      name: "New Branch",
    });
    expect(
      newBranch.closest('[data-slot="sectioned-panel-section-actions"]'),
    ).not.toBeNull();
  });

  test("offers branch actions only where they apply", async () => {
    const onBranch = vi.fn().mockResolvedValue(undefined);
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          branches: { truncated: false, branches },
        },
      },
      { onBranch },
    );
    const menuNames = () =>
      within(screen.getByRole("menu"))
        .getAllByRole("menuitem")
        .map((item) => item.textContent ?? "");
    // Switching, renaming and deleting are row-menu actions on a non-current
    // local branch; pull/push only target the checked-out branch.
    fireEvent.contextMenu(refButton("feature"));
    const localNames = menuNames();
    expect(localNames).toContain("Switch Branch…");
    expect(localNames).toContain("Rename Branch…");
    expect(localNames).toContain("Delete Branch");
    expect(localNames).not.toContain("Pull");
    expect(localNames).not.toContain("Push");
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Switch Branch…",
      }),
    );
    await waitFor(() =>
      expect(onBranch).toHaveBeenCalledWith("switch", { name: "feature" }),
    );
    // The current branch has no switch/delete: only pull and push.
    fireEvent.contextMenu(refButton("main"));
    const currentNames = menuNames();
    expect(currentNames).not.toContain("Switch Branch…");
    expect(currentNames).not.toContain("Delete Branch");
    expect(currentNames).toContain("Pull");
    expect(currentNames).toContain("Push");
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Pull" }),
    );
    await waitFor(() => expect(onBranch).toHaveBeenCalledWith("pull", {}));
    // Remote branches offer no switch, rename or delete.
    fireEvent.contextMenu(refButton("origin/main"));
    const remoteNames = menuNames();
    expect(remoteNames).not.toContain("Switch Branch…");
    expect(remoteNames).not.toContain("Rename Branch…");
    expect(remoteNames).not.toContain("Delete Branch");
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "New Branch from Here…",
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("switching runs the branch operation and surfaces refusals verbatim", async () => {
    const onBranch = vi
      .fn()
      .mockRejectedValueOnce(new Error("dest dirty, would be overwritten"));
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          branches: { truncated: false, branches },
        },
      },
      { onBranch },
    );
    // Switch lives in the row menu now: no inline button.
    expect(screen.queryByRole("button", { name: "Switch" })).toBeNull();
    fireEvent.contextMenu(refButton("feature"));
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Switch Branch…",
      }),
    );
    expect(onBranch).toHaveBeenCalledWith("switch", { name: "feature" });
    await waitFor(() =>
      expect(screen.getByText(/dest dirty, would be overwritten/)).toBeTruthy(),
    );
  });

  test("creates a branch through the dialog with inline validation and closes on promise resolution", async () => {
    const onBranch = vi.fn().mockResolvedValue(undefined);
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          branches: { truncated: false, branches },
        },
      },
      { onBranch },
    );
    fireEvent.click(screen.getByRole("button", { name: "New Branch" }));
    const dialog = screen.getByRole("dialog");
    // No submit at all from an empty name.
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(screen.getByText("Enter a branch name.")).toBeTruthy();
    expect(onBranch).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText("Branch name"), {
      target: { value: "alpha" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(onBranch).toHaveBeenCalledWith("create", {
        name: "alpha",
        startPoint: undefined,
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("keeps the dialogs enter-key submit working and reports a create refusal in the pane", async () => {
    const onBranch = vi.fn().mockRejectedValueOnce(new Error("name conflict"));
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          branches: { truncated: false, branches },
        },
      },
      { onBranch },
    );
    fireEvent.click(screen.getByRole("button", { name: "New Branch" }));
    const input = within(screen.getByRole("dialog")).getByLabelText(
      "Branch name",
    );
    fireEvent.change(input, { target: { value: "beta" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(screen.getByText(/name conflict/)).toBeTruthy());
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("git action menus (branches, stashes, changes header)", () => {
  const menuItems = () =>
    within(screen.getByRole("menu")).getAllByRole("menuitem");
  const menuItemNames = () => menuItems().map((item) => item.textContent ?? "");

  const branchSnapshot = () => ({
    ...ready,
    data: {
      ...ready.data,
      branches: {
        truncated: false,
        branches: [
          {
            name: "main",
            remote: false,
            current: true,
            commit: "aaaaaaaaaaaa",
            ahead: null,
            behind: null,
            reachableCommits: 12,
          },
          {
            name: "feature",
            remote: false,
            current: false,
            commit: "bbbbbbbbbbbb",
            ahead: null,
            behind: null,
            reachableCommits: null,
          },
          {
            name: "origin/main",
            remote: true,
            current: false,
            commit: "aaaaaaaaaaaa",
            ahead: null,
            behind: null,
            reachableCommits: 10,
          },
        ],
      },
    },
  });

  const branchRow = (name: string) => {
    const region = screen.getByRole("list", { name: "Branches" });
    const row = within(region).getByText(name).closest("button");
    if (!row) throw new Error(`row for ${name} missing`);
    return row;
  };

  test("a non-current local branch menu switches, renames, tags and deletes", async () => {
    const onBranch = vi.fn().mockResolvedValue(undefined);
    renderView(branchSnapshot(), { onBranch });
    fireEvent.contextMenu(branchRow("feature"));
    const names = menuItemNames();
    expect(names).toContain("Switch Branch…");
    expect(names).toContain("New Branch from Here…");
    expect(names).toContain("Rename Branch…");
    expect(names).toContain("Create Tag…");
    expect(names).toContain("Delete Branch");
    // Pull/push act on the checked-out branch only.
    expect(names).not.toContain("Pull");
    expect(names).not.toContain("Push");

    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Rename Branch…",
      }),
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.change(within(dialog).getByLabelText("New branch name"), {
      target: { value: "renamed" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Rename" }));
    await waitFor(() =>
      expect(onBranch).toHaveBeenCalledWith("rename", {
        name: "feature",
        newName: "renamed",
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    fireEvent.contextMenu(branchRow("feature"));
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Delete Branch",
      }),
    );
    const confirm = screen.getByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Delete" }));
    await waitFor(() =>
      expect(onBranch).toHaveBeenCalledWith("delete", { name: "feature" }),
    );

    fireEvent.contextMenu(branchRow("origin/main"));
    const remoteNames = menuItemNames();
    expect(remoteNames).not.toContain("Switch Branch…");
    expect(remoteNames).not.toContain("Rename Branch…");
    expect(remoteNames).not.toContain("Delete Branch");
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Create Tag…",
      }),
    );
    const tagDialog = screen.getByRole("dialog");
    fireEvent.change(within(tagDialog).getByLabelText("Tag name"), {
      target: { value: "v2.0" },
    });
    fireEvent.click(within(tagDialog).getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(onBranch).toHaveBeenCalledWith("createTag", {
        name: "origin/main",
        newName: "v2.0",
      }),
    );
  });

  test("the current branch menu carries pull and push but no switch/delete", async () => {
    const onBranch = vi.fn().mockResolvedValue(undefined);
    renderView(branchSnapshot(), { onBranch });
    fireEvent.contextMenu(branchRow("main"));
    const names = menuItemNames();
    expect(names).toContain("Pull");
    expect(names).toContain("Push");
    expect(names).not.toContain("Switch Branch…");
    expect(names).not.toContain("Delete Branch");
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Pull" }),
    );
    await waitFor(() => expect(onBranch).toHaveBeenCalledWith("pull", {}));
    fireEvent.contextMenu(branchRow("main"));
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", { name: "Push" }),
    );
    await waitFor(() => expect(onBranch).toHaveBeenCalledWith("push", {}));
  });

  test("stash rows apply, pop, rename and drop behind a confirmation", async () => {
    const onStash = vi.fn().mockResolvedValue(undefined);
    renderView(
      {
        ...ready,
        data: {
          ...ready.data,
          stashes: {
            entries: [
              { id: "stash-oid", message: "WIP feature", createdAt: "1" },
            ],
            truncated: false,
          },
        },
      },
      { onStash },
    );
    const row = screen.getByRole("button", { name: /WIP feature/ });

    fireEvent.contextMenu(row);
    const menu = within(screen.getByRole("menu"));
    expect(menu.getByRole("menuitem", { name: "Expand" })).toBeTruthy();
    fireEvent.click(menu.getByRole("menuitem", { name: "Apply Stash" }));
    await waitFor(() =>
      expect(onStash).toHaveBeenCalledWith("apply", { stashId: "stash-oid" }),
    );

    fireEvent.contextMenu(row);
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Rename Stash…",
      }),
    );
    const renameDialog = screen.getByRole("dialog");
    // The prompt is prefilled with the entry's current message.
    const messageField = within(renameDialog).getByLabelText("Message");
    expect(messageField).toHaveProperty("value", "WIP feature");
    fireEvent.change(messageField, { target: { value: "better name" } });
    fireEvent.click(
      within(renameDialog).getByRole("button", { name: "Rename" }),
    );
    await waitFor(() =>
      expect(onStash).toHaveBeenCalledWith("rename", {
        stashId: "stash-oid",
        message: "better name",
      }),
    );

    fireEvent.contextMenu(row);
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Drop Stash…",
      }),
    );
    const confirm = screen.getByRole("dialog");
    expect(within(confirm).getByText(/will be lost/)).toBeTruthy();
    fireEvent.click(within(confirm).getByRole("button", { name: "Drop" }));
    await waitFor(() =>
      expect(onStash).toHaveBeenCalledWith("drop", { stashId: "stash-oid" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  test("the changes header stages, discards with a confirmation, stashes and collapses", async () => {
    const onChanges = vi.fn().mockResolvedValue(undefined);
    const onStash = vi.fn().mockResolvedValue(undefined);
    renderView(ready, { onChanges, onStash });
    const strip = screen.getByRole("toolbar", { name: "Changes" });
    expect(
      strip.closest('[data-slot="sectioned-panel-section-actions"]'),
    ).not.toBeNull();

    fireEvent.click(
      within(strip).getByRole("button", { name: "Stage All Changes" }),
    );
    await waitFor(() => expect(onChanges).toHaveBeenCalledWith("stageAll"));

    fireEvent.click(
      within(strip).getByRole("button", { name: "Discard All Changes" }),
    );
    expect(onChanges).toHaveBeenCalledTimes(1); // confirms first
    const confirm = screen.getByRole("dialog");
    fireEvent.click(within(confirm).getByRole("button", { name: "Discard" }));
    await waitFor(() => expect(onChanges).toHaveBeenCalledWith("discardAll"));

    // The overflow menu carries the same actions in words.
    fireEvent.click(
      within(strip).getByRole("button", { name: "More changes actions" }),
    );
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Stash Staged Changes…",
      }),
    );
    const prompt = screen.getByRole("dialog");
    fireEvent.change(within(prompt).getByLabelText("Message"), {
      target: { value: "indexed bits" },
    });
    fireEvent.click(within(prompt).getByRole("button", { name: "Stash" }));
    await waitFor(() =>
      expect(onStash).toHaveBeenCalledWith("pushStaged", {
        message: "indexed bits",
      }),
    );

    // Right-clicking the strip opens the menu too; an empty stash message
    // is allowed there.
    fireEvent.contextMenu(strip);
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Stash All Changes…",
      }),
    );
    fireEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Stash" }),
    );
    await waitFor(() =>
      expect(onStash).toHaveBeenCalledWith("push", undefined),
    );

    // Collapse All folds every group of the changes tree.
    expect(screen.getAllByRole("treeitem").length).toBeGreaterThan(0);
    fireEvent.contextMenu(strip);
    fireEvent.click(
      within(screen.getByRole("menu")).getByRole("menuitem", {
        name: "Collapse All",
      }),
    );
    await waitFor(() =>
      expect(screen.queryAllByRole("treeitem")).toHaveLength(0),
    );
  });
});
