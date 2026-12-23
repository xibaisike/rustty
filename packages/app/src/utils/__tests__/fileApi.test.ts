import { afterEach, describe, expect, test, vi } from "vitest";
import {
  createFileDownloadUrl,
  createWorkspaceDirectory,
  deleteWorkspacePath,
  FileApiError,
  FileConflictError,
  fetchFileText,
  matchesFileNamePattern,
  normalizeFileApiPath,
  renameWorkspacePath,
  replaceWorkspaceContent,
  resolveFileNavigation,
  saveFileText,
  searchWorkspaceContent,
  uploadWorkspaceFile,
} from "../fileApi";

afterEach(() => vi.restoreAllMocks());

describe("matchesFileNamePattern", () => {
  test("supports plain substring queries", () => {
    expect(matchesFileNamePattern("api-test-1", "test")).toBe(true);
    expect(matchesFileNamePattern("api-test-1", "prod")).toBe(false);
  });

  test("supports wildcard search semantics", () => {
    expect(matchesFileNamePattern("api-test-1", "*test*")).toBe(true);
    expect(matchesFileNamePattern("api-test-1", "api-*")).toBe(true);
    expect(matchesFileNamePattern("api-test-1", "a?i-*")).toBe(true);
    expect(matchesFileNamePattern("api-test-1", "prod-*")).toBe(false);
  });
});

describe("normalizeFileApiPath", () => {
  test("accepts workspace-relative paths", () => {
    expect(normalizeFileApiPath("")).toBe("");
    expect(normalizeFileApiPath("nested/folder")).toBe("nested/folder");
  });

  describe("text and transfer clients", () => {
    test("reads text and etag", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            path: "readme.md",
            content: "# hi",
            encoding: "utf-8",
            size: 5,
            mtime: "now",
            etag: "sha256:a",
          }),
          { status: 200 },
        ),
      );
      await expect(fetchFileText("default", "readme.md")).resolves.toMatchObject({
        content: "# hi",
        etag: "sha256:a",
      });
    });

    test("surfaces structured API errors", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "not_found",
            message: "Missing file",
            path: "missing.txt",
          }),
          { status: 404 },
        ),
      );
      await expect(fetchFileText("default", "missing.txt")).rejects.toMatchObject({
        name: "FileApiError",
        status: 404,
        code: "not_found",
        path: "missing.txt",
      });
    });

    test("surfaces a typed conflict and sends If-Match", async () => {
      const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            error: "file_changed",
            message: "Changed",
            path: "a.txt",
          }),
          { status: 409 },
        ),
      );
      await expect(
        saveFileText("default", "a.txt", "new", "sha256:old"),
      ).rejects.toBeInstanceOf(FileConflictError);
      expect(fetchMock.mock.calls[0][1]).toMatchObject({
        method: "PUT",
        headers: {
          "Content-Type": "text/plain; charset=utf-8",
          "If-Match": "sha256:old",
        },
        body: "new",
      });
    });

    test("builds safe download URLs and uploads raw bodies", async () => {
      expect(createFileDownloadUrl("default", "dir/a.txt", "session")).toBe(
        "/api/files/download?project=default&path=dir%2Fa.txt&sessionId=session",
      );
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(
          JSON.stringify({
            path: "dir/a.txt",
            size: 3,
            mtime: "now",
            etag: "sha256:a",
          }),
          { status: 200 },
        ),
      );
      await expect(
        uploadWorkspaceFile("default", "dir/a.txt", new Blob(["abc"])),
      ).resolves.toMatchObject({ size: 3 });
    });

    test("rejects malformed navigation responses instead of falling back to root", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ state: "unknown" }), { status: 200 }),
      );
      await expect(resolveFileNavigation("default", "/workspace")).rejects.toThrow(
        "malformed",
      );
    });

    test("returns outside navigation state without an absolute file path fallback", async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(
        new Response(JSON.stringify({ state: "outsideWorkspace" }), {
          status: 200,
        }),
      );
      await expect(resolveFileNavigation("default", "/outside")).resolves.toEqual({
        state: "outsideWorkspace",
      });
    });
  });

  test("rejects traversal and absolute paths", () => {
    expect(() => normalizeFileApiPath("/etc/passwd")).toThrow();
    expect(() => normalizeFileApiPath("../secret")).toThrow();
    expect(() => normalizeFileApiPath("C:\\temp\\file")).toThrow();
  });
});

describe("workspace mutation clients", () => {
  function mockJsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  test("createWorkspaceDirectory POSTs the mkdir query and returns the created path", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(mockJsonResponse({ path: "docs/plans" }));
    await expect(createWorkspaceDirectory("default", "docs/plans")).resolves.toEqual({
      path: "docs/plans",
    });
    expect(fetchMock.mock.calls[0][0]).toBe(
      "/api/files/mkdir?project=default&path=docs%2Fplans",
    );
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "POST" });
  });

  test("createWorkspaceDirectory maps 409 to a typed conflict", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockJsonResponse(
        { error: "conflict", message: "Already exists", path: "docs" },
        409,
      ),
    );
    const error = await createWorkspaceDirectory("default", "docs").catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(FileConflictError);
    expect(error).toMatchObject({
      status: 409,
      code: "conflict",
      path: "docs",
    });
  });

  test("renameWorkspacePath POSTs a JSON body with both normalized paths", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(mockJsonResponse({ path: "lib/a.txt" }));
    await expect(
      renameWorkspacePath("default", "src/a.txt", "lib/a.txt"),
    ).resolves.toEqual({ path: "lib/a.txt" });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/files/rename");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ project: "default", path: "src/a.txt", newPath: "lib/a.txt" }),
    });
  });

  test("renameWorkspacePath surfaces a missing source as not_found and an occupied destination as conflict", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock.mockResolvedValueOnce(
      mockJsonResponse(
        { error: "not_found", message: "Missing source", path: "gone" },
        404,
      ),
    );
    const missing = await renameWorkspacePath("default", "gone", "dst").catch(
      (caught: unknown) => caught,
    );
    expect(missing).toBeInstanceOf(FileApiError);
    expect(missing).not.toBeInstanceOf(FileConflictError);
    expect(missing).toMatchObject({ status: 404, code: "not_found" });

    fetchMock.mockResolvedValueOnce(
      mockJsonResponse(
        { error: "conflict", message: "Destination exists", path: "dst" },
        409,
      ),
    );
    await expect(renameWorkspacePath("default", "src", "dst")).rejects.toBeInstanceOf(
      FileConflictError,
    );
  });

  test("deleteWorkspacePath sends recursive=1 only when asked", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    fetchMock
      .mockResolvedValueOnce(mockJsonResponse({ path: "docs" }))
      .mockResolvedValueOnce(mockJsonResponse({ path: "docs/inner" }));
    await expect(deleteWorkspacePath("default", "docs")).resolves.toEqual({
      path: "docs",
    });
    expect(fetchMock.mock.calls[0][0]).toBe("/api/files/text?project=default&path=docs");
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ method: "DELETE" });

    await expect(
      deleteWorkspacePath("default", "docs/inner", { recursive: true }),
    ).resolves.toEqual({ path: "docs/inner" });
    expect(fetchMock.mock.calls[1][0]).toBe(
      "/api/files/text?project=default&path=docs%2Finner&recursive=1",
    );
    expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "DELETE" });
  });

  test("deleteWorkspacePath parses structured error bodies without the flag", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockJsonResponse(
        { error: "path_not_file", message: "Not a file", path: "docs" },
        400,
      ),
    );
    await expect(deleteWorkspacePath("default", "docs")).rejects.toMatchObject({
      name: "FileApiError",
      status: 400,
      code: "path_not_file",
      path: "docs",
    });
  });

  test("mutation clients reject unsafe paths before fetching", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    await expect(
      createWorkspaceDirectory("default", "../escape"),
    ).rejects.toThrow("Invalid workspace path");
    await expect(
      renameWorkspacePath("default", "ok", "/etc/passwd"),
    ).rejects.toThrow("Invalid workspace path");
    await expect(
      deleteWorkspacePath("default", "a\\b", { recursive: true }),
    ).rejects.toThrow("Invalid workspace path");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("mutation clients fall back to typed defaults on non-JSON error bodies", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("proxy said no", { status: 502 }),
    );
    await expect(createWorkspaceDirectory("default", "docs")).rejects.toMatchObject({
      name: "FileApiError",
      status: 502,
      code: "request_failed",
      message: "File request failed: 502",
    });
  });
});

describe("workspace content search and replace clients", () => {
  function mockJsonResponse(body: unknown, status = 200): Response {
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  }

  test("searchWorkspaceContent serializes query, flags, patterns and cursor", async () => {
    const page = {
      files: [
        {
          path: "src/main.rs",
          etag: "sha256:a",
          totalMatches: 1,
          truncated: false,
          matches: [
            {
              line: 3,
              column: 8,
              match: "todo",
              lineText: "  let todo = 1;",
              start: 43,
              end: 47,
            },
          ],
        },
      ],
      complete: false,
      nextCursor: "c1",
      skippedBinary: 2,
      skippedLarge: 1,
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(mockJsonResponse(page));
    const result = await searchWorkspaceContent("default", "todo", {
      path: "src",
      matchCase: true,
      wholeWord: true,
      regex: true,
      include: "*.rs,docs/*",
      exclude: "target",
      limit: 50,
      cursor: "c0",
    });
    expect(result).toEqual(page);
    const [url] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "/api/files/content/search?" +
        "project=default&query=todo&path=src&matchCase=1&wholeWord=1&" +
        "regex=1&" +
        "include=*.rs%2Cdocs%2F*&exclude=target&limit=50&cursor=c0",
    );
  });

  test("searchWorkspaceContent omits unset options", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockJsonResponse({
        files: [],
        complete: true,
        skippedBinary: 0,
        skippedLarge: 0,
      }),
    );
    await searchWorkspaceContent("default", "needle");
    const [url] = fetchMock.mock.calls[0] as [string, RequestInit?];
    expect(new URL(url, "http://x").search).toBe("?project=default&query=needle");
  });

  test("searchWorkspaceContent maps structured errors", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      mockJsonResponse(
        { error: "bad_request", message: "Invalid regex." },
        400,
      ),
    );
    await expect(searchWorkspaceContent("default", "(")).rejects.toMatchObject({
      name: "FileApiError",
      status: 400,
      code: "bad_request",
    });
  });

  test("replaceWorkspaceContent carries etags, edits and query context", async () => {
    const outcome = {
      results: [
        { path: "a.txt", status: "replaced", etag: "sha256:new" },
        { path: "b.txt", status: "conflict" },
        { path: "c.txt", status: "error", code: "not_found", message: "gone" },
      ],
    };
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(mockJsonResponse(outcome));
    const result = await replaceWorkspaceContent(
      "default",
      [
        {
          path: "a.txt",
          etag: "sha256:old",
          edits: [{ start: 10, end: 15, replacement: "user-$1" }],
        },
        { path: "b.txt", etag: "sha256:b", edits: [] },
        { path: "c.txt", etag: "sha256:c", edits: [] },
      ],
      { query: "user_(\\d+)", regex: true, matchCase: true },
    );
    expect(result).toEqual(outcome);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/files/content/replace");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      project: "default",
      query: "user_(\\d+)",
      matchCase: true,
      regex: true,
      files: [
        {
          path: "a.txt",
          etag: "sha256:old",
          edits: [{ start: 10, end: 15, replacement: "user-$1" }],
        },
        { path: "b.txt", etag: "sha256:b", edits: [] },
        { path: "c.txt", etag: "sha256:c", edits: [] },
      ],
    });
  });

  test("replaceWorkspaceContent validates paths before fetching", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    await expect(
      replaceWorkspaceContent("default", [{ path: "../escape", etag: "x", edits: [] }]),
    ).rejects.toThrow("Invalid workspace path");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
