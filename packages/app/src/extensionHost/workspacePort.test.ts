import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createWorkspacePort } from "./workspacePort";

const port = createWorkspacePort("default");

interface Page {
  /** The workspace-relative paths the search answers. */
  readonly files: readonly string[];
  readonly complete?: boolean;
  readonly nextCursor?: string;
}

const json = (page: Page): Response =>
  new Response(
    JSON.stringify({
      files: page.files.map((path) => ({
        name: path.slice(path.lastIndexOf("/") + 1),
        path,
        type: "file",
        size: 0,
        mtime: "2026-01-01T00:00:00.000Z",
      })),
      complete: page.complete ?? true,
      ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}),
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );

let fetchSpy: ReturnType<typeof vi.spyOn>;

/** Answers every search with the pages given, in order. */
function stubPages(pages: readonly Page[]): void {
  let asked = 0;
  fetchSpy.mockImplementation(async () => {
    const page = pages[Math.min(asked, pages.length - 1)];
    asked += 1;
    return json(page);
  });
}

const urls = (): string[] =>
  fetchSpy.mock.calls.map((call: unknown[]) => String(call[0]));

beforeEach(() => {
  fetchSpy = vi.spyOn(globalThis, "fetch");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("workspace port", () => {
  it("finds a file whose path matches the pattern", async () => {
    stubPages([{ files: ["Cargo.toml", "notes.txt"] }]);

    await expect(port.checkExists([""], ["Cargo.toml"])).resolves.toBe(true);
    expect(urls()[0]).toContain("name=Cargo.toml");
    expect(urls()[0]).not.toContain("path=");
  });

  it("matches a pattern's directory segments", async () => {
    stubPages([{ files: ["crates/a/Cargo.toml"] }]);

    await expect(port.checkExists([""], ["crates/*/Cargo.toml"])).resolves.toBe(
      true,
    );
    await expect(port.checkExists([""], ["*/*/Cargo.toml"])).resolves.toBe(
      true,
    );
    // A single star spans one directory, not the two this path holds.
    await expect(port.checkExists([""], ["*/Cargo.toml"])).resolves.toBe(false);
    await expect(port.checkExists([""], ["src/Cargo.toml"])).resolves.toBe(
      false,
    );
  });

  it("spans any number of directories with a double star", async () => {
    stubPages([{ files: ["src/a/b/c.ts"] }]);

    await expect(port.checkExists([""], ["src/**/*.ts"])).resolves.toBe(true);
    await expect(port.checkExists([""], ["**/*.ts"])).resolves.toBe(true);
    await expect(port.checkExists([""], ["src/*.ts"])).resolves.toBe(false);
  });

  it("asks for every name when the pattern ends in a double star", async () => {
    stubPages([{ files: ["src/a.ts", "other/b.ts"] }]);

    await expect(port.checkExists([""], ["src/**"])).resolves.toBe(true);
    expect(urls()[0]).toContain("name=*");
    await expect(port.checkExists([""], ["docs/**"])).resolves.toBe(false);
  });

  it("expands a pattern's braces into one search per alternative", async () => {
    stubPages([{ files: ["a.js"] }]);

    await expect(port.checkExists([""], ["*.{ts,js}"])).resolves.toBe(true);
    expect(urls()).toHaveLength(2);
    expect(urls()[0]).toContain("name=*.ts");
    expect(urls()[1]).toContain("name=*.js");
  });

  it("keeps asking until the search is complete or a match is found", async () => {
    stubPages([
      { files: ["notes.txt"], complete: false, nextCursor: "second" },
      { files: ["Cargo.toml"] },
    ]);

    await expect(port.checkExists([""], ["Cargo.toml"])).resolves.toBe(true);
    expect(urls()).toHaveLength(2);
    expect(urls()[1]).toContain("cursor=second");
  });

  it("answers false when a completed search holds no match", async () => {
    stubPages([{ files: ["notes.txt"] }]);

    await expect(port.checkExists([""], ["Cargo.toml"])).resolves.toBe(false);
    expect(urls()).toHaveLength(1);
  });

  it("searches under a folder and matches the path relative to it", async () => {
    stubPages([{ files: ["nested/Cargo.toml", "other/Cargo.toml"] }]);

    await expect(port.checkExists(["nested"], ["Cargo.toml"])).resolves.toBe(
      true,
    );
    expect(urls()[0]).toContain("path=nested");
    await expect(port.checkExists(["nested"], ["*/Cargo.toml"])).resolves.toBe(
      false,
    );
  });

  it("answers false for a pattern that names no path at all", async () => {
    stubPages([{ files: ["Cargo.toml"] }]);

    await expect(port.checkExists([""], ["", "/", "./"])).resolves.toBe(false);
    expect(urls()).toEqual([]);
  });

  it("answers a failing search with the failure", async () => {
    fetchSpy.mockResolvedValue(
      new Response(JSON.stringify({ error: "not_found", message: "gone" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      }),
    );

    await expect(port.checkExists([""], ["Cargo.toml"])).rejects.toMatchObject({
      code: "not_found",
    });
  });
});
