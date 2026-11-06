import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  fetchBranches,
  fetchChanges,
  fetchRepositoryContext,
  fetchStashes,
  fetchTags,
  type BranchesResponse,
  type ChangesResponse,
  type RepositoryContext,
  type StashesResponse,
  type TagsResponse,
} from "../../../utils/gitApi";
import { useActiveSession } from "../../../dock/controller/ActiveSessionController";
import { GitPanel } from "../GitPanel";
import { useGitQuery } from "../GitQueryStore";
import {
  resetSharedGitQueryStore,
  sharedGitQueryStore,
} from "../sharedGitQueryStore";

// The Git panel's repository watch is an EventSource hub; jsdom has none.
vi.mock("../../filesystem/WatchHub", () => ({
  WatchHub: class {
    start() {}
    close() {}
  },
}));

vi.mock("../../../utils/gitApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../../utils/gitApi")>();
  return {
    ...actual,
    fetchRepositoryContext: vi.fn(),
    fetchChanges: vi.fn(),
    fetchBranches: vi.fn(),
    fetchStashes: vi.fn(),
    fetchTags: vi.fn(),
  };
});

const context: RepositoryContext = {
  state: "ready",
  repository: "/repo",
  head: "abc123",
};
const changes: ChangesResponse = {
  entries: [
    { path: "src/a.ts", oldPath: null, states: ["staged"] },
    { path: "src/b.ts", oldPath: null, states: ["unstaged"] },
  ],
  clean: false,
  truncated: false,
};
const branches: BranchesResponse = {
  truncated: false,
  branches: [
    {
      name: "main",
      remote: false,
      current: true,
      commit: "abc123",
      reachableCommits: 1,
      ahead: 0,
      behind: 0,
    },
  ],
};
const stashes: StashesResponse = { entries: [], truncated: false };
const tags: TagsResponse = { tags: [], truncated: false };

/** Second subscriber mirroring what the Info panel does. */
function Probe() {
  const snapshot = useGitQuery(sharedGitQueryStore());
  const count =
    snapshot.status === "ready" ? snapshot.data.changes.entries.length : null;
  return <span data-testid="probe-changes">{count ?? "none"}</span>;
}

function Bootstrap() {
  const { publishSessionMeta, activateSession } = useActiveSession();
  return (
    <button
      onClick={() => {
        publishSessionMeta("s1", {
          cwd: "/repo",
          git_branch: "main",
          git_commit: "abc123",
          shell: null,
        });
        activateSession("s1");
      }}
    >
      start
    </button>
  );
}

beforeEach(() => {
  resetSharedGitQueryStore();
  vi.mocked(fetchRepositoryContext).mockResolvedValue(context);
  vi.mocked(fetchChanges).mockResolvedValue(changes);
  vi.mocked(fetchBranches).mockResolvedValue(branches);
  vi.mocked(fetchStashes).mockResolvedValue(stashes);
  vi.mocked(fetchTags).mockResolvedValue(tags);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("shared Git query store", () => {
  test("GitPanel and a second subscriber share one store (no parallel query)", async () => {
    render(
      <>
        <Bootstrap />
        <GitPanel />
        <Probe />
      </>,
    );

    screen.getByText("start").click();

    // Both consumers render the same underlying snapshot. GitPanel breaks
    // paths into directory/basename spans, so match on substrings.
    expect(await screen.findByText("a.ts", { exact: false })).toBeTruthy();
    expect(await screen.findByText("b.ts", { exact: false })).toBeTruthy();
    expect(screen.getByTestId("probe-changes").textContent).toBe("2");

    // One store, one set of backend queries for the shared context.
    expect(vi.mocked(fetchRepositoryContext).mock.calls).toHaveLength(1);
    expect(vi.mocked(fetchChanges).mock.calls).toHaveLength(1);
    expect(vi.mocked(fetchRepositoryContext).mock.calls[0][0]).toEqual({
      sessionId: "s1",
      cwd: "/repo",
    });
  });
});
