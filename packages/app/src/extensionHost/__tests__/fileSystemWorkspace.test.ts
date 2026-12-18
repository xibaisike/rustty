/**
 * The extension host's file-system service against a temporary workspace of
 * real files (change add-browser-extension-host, task 6.3). The service and
 * its port live in the extension-host package, which is typed for the browser
 * only; the workspace a test needs is a real directory, so the exercise runs
 * here, over the same port contract ttyx's file access fulfils.
 */

import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFileSystemServices,
  documentUri,
  type UriComponents,
} from "@ttyx/extension-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { nodeFilePort } from "./nodeFilePort";

const root: UriComponents = {
  $mid: 1,
  scheme: "file",
  authority: "",
  path: "/workspace",
  query: "",
  fragment: "",
};

const uri = (path: string): UriComponents =>
  path === "" ? root : documentUri(root, path);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

let parent: string;
let workspace: string;
let services: ReturnType<typeof createFileSystemServices>;

const call = (method: string, args: unknown[]): Promise<unknown> =>
  services.handlers.MainThreadFileSystem[method](
    method,
    args,
    undefined,
  ) as Promise<unknown>;

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "ttyx-extension-host-"));
  workspace = join(parent, "workspace");
  await mkdir(workspace);
  services = createFileSystemServices({ port: nodeFilePort(workspace), root });
});

afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

describe("file-system service over a temporary workspace", () => {
  it("writes a file the workspace then holds", async () => {
    await call("$writeFile", [uri("notes.txt"), encoder.encode("hello")]);

    expect(await readFile(join(workspace, "notes.txt"), "utf8")).toBe("hello");
  });

  it("reads a file's bytes back", async () => {
    await writeFile(join(workspace, "notes.txt"), "hello");

    const bytes = (await call("$readFile", [uri("notes.txt")])) as Uint8Array;

    expect(decoder.decode(bytes)).toBe("hello");
  });

  it("creates a directory", async () => {
    await call("$mkdir", [uri("docs")]);

    expect((await stat(join(workspace, "docs"))).isDirectory()).toBe(true);
  });

  it("lists a directory's entries with their types", async () => {
    await mkdir(join(workspace, "docs"));
    await writeFile(join(workspace, "notes.txt"), "hello");

    const entries = (await call("$readdir", [uri("")])) as [string, number][];

    expect([...entries].sort()).toEqual([
      ["docs", 2],
      ["notes.txt", 1],
    ]);
  });

  it("deletes a file, and a directory when the call asks for it", async () => {
    await writeFile(join(workspace, "notes.txt"), "hello");
    await mkdir(join(workspace, "docs"));
    await writeFile(join(workspace, "docs", "a.txt"), "a");

    await call("$delete", [uri("notes.txt"), { recursive: false }]);
    await call("$delete", [uri("docs"), { recursive: true }]);

    await expect(stat(join(workspace, "notes.txt"))).rejects.toThrow();
    await expect(stat(join(workspace, "docs"))).rejects.toThrow();
  });

  it("answers a stat with the entry's type, size and times", async () => {
    await writeFile(join(workspace, "notes.txt"), "hello");

    const stat = (await call("$stat", [uri("notes.txt")])) as {
      type: number;
      size: number;
      mtime: number;
    };

    expect(stat.type).toBe(1);
    expect(stat.size).toBe(5);
    expect(stat.mtime).toBeGreaterThan(0);
  });

  it("leaves a file outside the workspace untouched", async () => {
    const outside = join(parent, "secret.txt");
    await writeFile(outside, "secret");

    await expect(
      call("$writeFile", [
        { ...root, path: "/secret.txt" },
        encoder.encode("x"),
      ]),
    ).rejects.toMatchObject({ name: "NoPermissions" });
    await expect(
      call("$readFile", [{ ...root, path: "/workspace/../secret.txt" }]),
    ).rejects.toMatchObject({ name: "NoPermissions" });

    expect(await readFile(outside, "utf8")).toBe("secret");
  });

  it("answers a failure with the code the protocol names", async () => {
    await call("$mkdir", [uri("docs")]);

    await expect(call("$readFile", [uri("missing.txt")])).rejects.toMatchObject(
      { name: "EntryNotFound" },
    );
    await expect(call("$mkdir", [uri("docs")])).rejects.toMatchObject({
      name: "EntryExists",
    });
  });
});
