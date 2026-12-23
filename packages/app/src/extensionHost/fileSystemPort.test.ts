import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFileSystemPort } from "./fileSystemPort";

const port = createFileSystemPort("default");
const encoder = new TextEncoder();
const decoder = new TextDecoder();

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const treeEntry = (
  name: string,
  type: "directory" | "file" | "other",
  extra: Record<string, unknown> = {},
) => ({ name, path: name, type, mtime: "2026-01-01T00:00:00.000Z", ...extra });

let fetchSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("file-system port", () => {
  it("reads a file's bytes through the download route", async () => {
    fetchSpy.mockResolvedValue(
      new Response(encoder.encode("hello"), { status: 200 }),
    );

    const bytes = await port.readFile("notes.txt");

    expect(decoder.decode(bytes)).toBe("hello");
    expect(fetchSpy.mock.calls[0][0]).toContain(
      "/api/files/download?project=default&path=notes.txt",
    );
  });

  it("answers a missing file with the code the protocol names", async () => {
    fetchSpy.mockResolvedValue(
      json({ error: "not_found", message: "No such file." }, 404),
    );

    await expect(port.readFile("missing.txt")).rejects.toMatchObject({
      name: "EntryNotFound",
    });
  });

  it("writes a file's bytes through the upload route", async () => {
    fetchSpy.mockResolvedValue(
      json({ path: "notes.txt", size: 5, mtime: "now", etag: "e" }),
    );

    await port.writeFile("notes.txt", encoder.encode("hello"));

    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toContain("/api/files/upload?project=default&path=notes.txt");
    expect(init?.method).toBe("POST");
    expect(decoder.decode(init?.body as Uint8Array)).toBe("hello");
  });

  it("creates a directory, and reports an existing one", async () => {
    fetchSpy.mockResolvedValueOnce(json({ path: "docs" }));
    await port.createDirectory("docs");
    expect(fetchSpy.mock.calls[0][0]).toContain(
      "/api/files/mkdir?project=default&path=docs",
    );

    fetchSpy.mockResolvedValueOnce(
      json({ error: "conflict", message: "exists" }, 409),
    );
    await expect(port.createDirectory("docs")).rejects.toMatchObject({
      name: "EntryExists",
    });
  });

  it("lists a directory across the listing's pages", async () => {
    fetchSpy
      .mockResolvedValueOnce(
        json({
          path: "",
          entries: [treeEntry("docs", "directory"), treeEntry("a.txt", "file")],
          nextCursor: "next",
        }),
      )
      .mockResolvedValueOnce(
        json({ path: "", entries: [treeEntry("b.txt", "file")] }),
      );

    const entries = await port.readDirectory("");

    expect(entries).toEqual([
      { name: "docs", type: "directory" },
      { name: "a.txt", type: "file" },
      { name: "b.txt", type: "file" },
    ]);
    expect(fetchSpy.mock.calls[1][0]).toContain("cursor=next");
  });

  it("answers a stat from the parent directory's listing", async () => {
    fetchSpy.mockResolvedValue(
      json({
        path: "docs",
        entries: [
          treeEntry("a.txt", "file", { size: 5 }),
          treeEntry("nested", "directory"),
        ],
      }),
    );

    expect(await port.stat("docs/a.txt")).toEqual({
      type: "file",
      size: 5,
      ctime: Date.parse("2026-01-01T00:00:00.000Z"),
      mtime: Date.parse("2026-01-01T00:00:00.000Z"),
    });
    expect(fetchSpy.mock.calls[0][0]).toContain("path=docs");
  });

  it("reports an entry the listing does not hold", async () => {
    fetchSpy.mockResolvedValue(json({ path: "", entries: [] }));

    await expect(port.stat("missing.txt")).rejects.toMatchObject({
      name: "EntryNotFound",
    });
  });

  it("answers the workspace folder itself as a directory", async () => {
    expect(await port.stat("")).toEqual({
      type: "directory",
      size: 0,
      ctime: 0,
      mtime: 0,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("deletes a path, passing the recursive flag on", async () => {
    fetchSpy.mockResolvedValue(json({ path: "docs" }));

    await port.delete("docs", { recursive: true });

    expect(fetchSpy.mock.calls[0][0]).toContain(
      "/api/files/text?project=default&path=docs&recursive=1",
    );
    expect(fetchSpy.mock.calls[0][1]?.method).toBe("DELETE");
  });

  it("reports a path the file API refuses", async () => {
    fetchSpy.mockResolvedValue(
      json({ error: "path_not_directory", message: "not a directory" }, 400),
    );

    await expect(port.readDirectory("notes.txt")).rejects.toMatchObject({
      name: "EntryNotADirectory",
    });
  });
});
