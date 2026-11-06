import { afterEach, describe, expect, test, vi } from "vitest";
import {
  GitApiError,
  fetchChanges,
  fetchCommitFiles,
  fetchCommits,
  fetchFileDiff,
  fetchRepositoryContext,
  fetchTags,
  parseCommitFiles,
  parseCommits,
  parseTags,
  runBranchOperation,
  runChangesOperation,
  parseDiff,
} from "../gitApi";

afterEach(() => {
  vi.restoreAllMocks();
  window.history.replaceState({}, "", "/");
});

describe("Git API client", () => {
  test("uses the configured mount path and forwards abort signals", async () => {
    window.history.replaceState({}, "", "/terminal/");
    const signal = new AbortController().signal;
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(
          JSON.stringify({ state: "ready", repository: "repo", head: "main" }),
        ),
      );

    await expect(
      fetchRepositoryContext(
        { sessionId: "s 1", cwd: "/workspace/repo" },
        signal,
      ),
    ).resolves.toEqual({ state: "ready", repository: "repo", head: "main" });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/terminal/api/git/context?cwd=%2Fworkspace%2Frepo&sessionId=s+1",
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ signal });
  });

  test("maps the service's porcelain columns onto the names the kit reads", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          entries: [
            {
              path: "new.ts",
              oldPath: null,
              states: ["untracked"],
              index: "?",
              workingDir: "?",
            },
            {
              path: "renamed.ts",
              oldPath: "old.ts",
              states: ["staged"],
              index: "R",
            },
            {
              path: "edited.ts",
              oldPath: null,
              states: ["staged", "unstaged"],
              index: "M",
              workingDir: "M",
            },
          ],
          clean: false,
          truncated: false,
        }),
      ),
    );
    await expect(
      fetchChanges({ sessionId: "s", cwd: "/workspace" }),
    ).resolves.toMatchObject({
      entries: [
        { path: "new.ts", index: "?", working_dir: "?" },
        { path: "renamed.ts", oldPath: "old.ts", index: "R", working_dir: undefined },
        { path: "edited.ts", index: "M", working_dir: "M" },
      ],
    });
  });

  test("parses explicit unavailable diff states", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          oldPath: null,
          newPath: "image.png",
          availability: "binary",
          hunks: [],
          truncated: false,
        }),
      ),
    );
    await expect(
      fetchFileDiff(
        { sessionId: "s", cwd: "/workspace" },
        { path: "image.png", source: "untracked" },
      ),
    ).resolves.toMatchObject({ availability: "binary", hunks: [] });
    expect(() =>
      parseDiff({
        oldPath: null,
        newPath: "bad",
        availability: "mystery",
        hunks: [],
        truncated: false,
      }),
    ).toThrow("malformed");
  });

  test("fetches paged commits with an encoded ref and cursor", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          commits: [
            {
              id: "0123456789abcdef0123456789abcdef01234567",
              summary: "first line",
              author: "Test User",
              committedAt: "2026-01-02T03:04:05+00:00",
            },
          ],
          truncated: true,
        }),
      ),
    );
    await expect(
      fetchCommits(
        { sessionId: "s", cwd: "/workspace" },
        { ref: "feature/x", limit: 40, cursor: "deadbeef" },
      ),
    ).resolves.toMatchObject({ truncated: true });
    const url = fetchMock.mock.calls[0][0] as string;
    expect(url).toContain("ref=feature%2Fx");
    expect(url).toContain("cursor=deadbeef");
    expect(url).toContain("limit=40");
    expect(
      parseCommits({
        commits: [
          { id: "a", summary: "s", author: "u", committedAt: null },
        ],
        truncated: false,
      }),
    ).toMatchObject({ commits: [{ committedAt: null }] });
    expect(() =>
      parseCommits({ commits: [{ id: 1 }], truncated: false }),
    ).toThrow("malformed");
  });

  test("fetches commit files and validates their payload", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          files: [
            { path: "renamed.ts", oldPath: "old.ts", status: "R" },
            { path: "added.ts", oldPath: null, status: "A" },
          ],
          truncated: false,
        }),
      ),
    );
    await expect(
      fetchCommitFiles({ sessionId: "s", cwd: "/workspace" }, "abc/def"),
    ).resolves.toMatchObject({
      files: [
        { path: "renamed.ts", oldPath: "old.ts", status: "R" },
        { path: "added.ts", oldPath: null, status: "A" },
      ],
    });
    expect(fetchMock.mock.calls[0][0]).toContain("/commits/abc%2Fdef/files?");
    expect(() =>
      parseCommitFiles({ files: [{ status: 1 }], truncated: false }),
    ).toThrow("malformed");
  });

  test("fetches tags with optional annotations", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          tags: [
            { name: "v1.0", commit: "abc", message: "release one" },
            { name: "uploaded", commit: "def", message: null },
          ],
          truncated: false,
        }),
      ),
    );
    await expect(
      fetchTags({ sessionId: "s", cwd: "/workspace" }),
    ).resolves.toMatchObject({
      tags: [
        { name: "v1.0", commit: "abc", message: "release one" },
        { name: "uploaded", commit: "def", message: null },
      ],
    });
    expect(fetchMock.mock.calls[0][0]).toContain("/tags?");
    expect(() => parseTags({ tags: [{ name: 1 }], truncated: false })).toThrow(
      "malformed",
    );
  });

  test("sends commitId only for commit diff sources", async () => {
    const diffBody = () =>
      JSON.stringify({
        oldPath: null,
        newPath: "a.ts",
        availability: "text",
        hunks: [],
        truncated: false,
      });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(diffBody()));
    await fetchFileDiff(
      { sessionId: "s", cwd: "/workspace" },
      { path: "a.ts", oldPath: "b.ts", source: "commit", commitId: "cafe" },
    );
    const commitUrl = fetchMock.mock.calls[0][0] as string;
    expect(commitUrl).toContain("source=commit");
    expect(commitUrl).toContain("commitId=cafe");
    await fetchFileDiff(
      { sessionId: "s", cwd: "/workspace" },
      { path: "a.ts", source: "staged", commitId: "cafe" },
    );
    expect(fetchMock.mock.calls[1][0] as string).not.toContain("commitId");
  });

  test("posts branch operations with an optional start point", async () => {
    const branchBody = () =>
      JSON.stringify({
        branches: { branches: [], truncated: false },
        context: { state: "ready", repository: "/repo", head: "feature/x" },
      });
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => new Response(branchBody()));
    await expect(
      runBranchOperation(
        { sessionId: "s", cwd: "/workspace" },
        "create",
        { name: "feature/x", startPoint: "HEAD~1" },
      ),
    ).resolves.toMatchObject({ context: { head: "feature/x" } });
    const [, init] = fetchMock.mock.calls[0];
    expect(init?.method).toBe("POST");
    expect(JSON.parse(init?.body as string)).toEqual({
      sessionId: "s",
      cwd: "/workspace",
      operation: "create",
      name: "feature/x",
      startPoint: "HEAD~1",
      newName: null,
    });
    await runBranchOperation(
      { sessionId: "s", cwd: "/workspace" },
      "switch",
      { name: "main" },
    );
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
      sessionId: "s",
      cwd: "/workspace",
      operation: "switch",
      name: "main",
      startPoint: null,
      newName: null,
    });
  });

  test("posts rename/pull/createTag shapes and changes operations", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(
        async () =>
          new Response(
            JSON.stringify({
              branches: { branches: [], truncated: false },
              context: { state: "ready", repository: "/repo", head: "main" },
              changes: { entries: [], clean: true, truncated: false },
            }),
          ),
      );
    await runBranchOperation(
      { sessionId: "s", cwd: "/workspace" },
      "rename",
      { name: "old", newName: "new" },
    );
    expect(JSON.parse(fetchMock.mock.calls[0][1]?.body as string)).toEqual({
      sessionId: "s",
      cwd: "/workspace",
      operation: "rename",
      name: "old",
      startPoint: null,
      newName: "new",
    });
    // pull/push carry no names at all.
    await runBranchOperation({ sessionId: "s", cwd: "/workspace" }, "pull", {});
    expect(JSON.parse(fetchMock.mock.calls[1][1]?.body as string)).toEqual({
      sessionId: "s",
      cwd: "/workspace",
      operation: "pull",
      name: null,
      startPoint: null,
      newName: null,
    });
    const response = await runChangesOperation(
      { sessionId: "s", cwd: "/workspace" },
      "discardAll",
    );
    expect(fetchMock.mock.calls[2][0] as string).toContain("/changes");
    expect(JSON.parse(fetchMock.mock.calls[2][1]?.body as string)).toEqual({
      sessionId: "s",
      cwd: "/workspace",
      operation: "discardAll",
    });
    expect(response.changes.clean).toBe(true);
  });

  test("surfaces structured API errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "capability_unavailable",
          message: "Git fallback is unavailable.",
          path: "src/main.rs",
        }),
        { status: 503 },
      ),
    );
    const request = fetchRepositoryContext({
      sessionId: "s",
      cwd: "/workspace",
    });
    await expect(request).rejects.toBeInstanceOf(GitApiError);
    await expect(request).rejects.toMatchObject({
      status: 503,
      code: "capability_unavailable",
      path: "src/main.rs",
    });
  });
});
