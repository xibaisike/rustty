import { decodeUtf8, encodeUtf8, NID, readU32BE } from "@ttyx/vscode-protocol";
import { beforeEach, describe, expect, it } from "vitest";
import { createHostRpc } from "../src/rpc.js";
import { createFileSystemServices } from "../src/services/file-system/index.js";
import { FileSystemError } from "../src/services/file-system/port.js";
import {
  createServiceDispatch,
  ServiceRegistry,
} from "../src/services/registry.js";
import { UnimplementedCalls } from "../src/services/unimplemented.js";
import {
  createUnsupportedPolicy,
  UnsupportedCallError,
} from "../src/services/unsupported.js";
import type { UriComponents } from "../src/uri.js";
import { documentUri } from "../src/workspace-path.js";
import {
  connectHost,
  type Frame,
  REPLY_OK_BUFFER,
  REPLY_OK_EMPTY,
  REQUEST,
} from "./support/extension-host-peer.js";
import { MemoryFileSystem } from "./support/memory-file-system.js";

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

let workspace: MemoryFileSystem;
let services: ReturnType<typeof createFileSystemServices>;

const call = (method: string, args: unknown[]): Promise<unknown> =>
  services.handlers.MainThreadFileSystem[method](
    method,
    args,
    undefined,
  ) as Promise<unknown>;

async function waitFor<T>(
  read: () => T | undefined,
  timeoutMs = 1000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error("timed out waiting for a frame");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

beforeEach(() => {
  workspace = new MemoryFileSystem();
  services = createFileSystemServices({ port: workspace, root });
});

describe("file-system service", () => {
  it("writes a file the workspace then holds", async () => {
    await call("$writeFile", [uri("notes.txt"), encodeUtf8("hello")]);

    expect(decodeUtf8(await workspace.readFile("notes.txt"))).toBe("hello");
  });

  it("reads a file's bytes back", async () => {
    await workspace.writeFile("notes.txt", encodeUtf8("hello"));

    const bytes = (await call("$readFile", [uri("notes.txt")])) as Uint8Array;

    expect(decodeUtf8(bytes)).toBe("hello");
  });

  it("creates a directory", async () => {
    await call("$mkdir", [uri("docs")]);

    expect((await workspace.stat("docs")).type).toBe("directory");
  });

  it("lists a directory's entries with their types", async () => {
    await call("$mkdir", [uri("docs")]);
    await call("$writeFile", [uri("notes.txt"), encodeUtf8("hello")]);

    const entries = (await call("$readdir", [uri("")])) as [string, number][];

    expect([...entries].sort()).toEqual([
      ["docs", 2],
      ["notes.txt", 1],
    ]);
  });

  it("deletes a file, and a directory when the call asks for it", async () => {
    await call("$mkdir", [uri("docs")]);
    await call("$writeFile", [uri("docs/a.txt"), encodeUtf8("a")]);
    await call("$writeFile", [uri("notes.txt"), encodeUtf8("hello")]);

    await call("$delete", [uri("notes.txt"), { recursive: false }]);
    await call("$delete", [uri("docs"), { recursive: true }]);

    expect(workspace.paths()).toEqual([]);
  });

  it("answers a stat with the entry's type, size and times", async () => {
    await call("$writeFile", [uri("notes.txt"), encodeUtf8("hello")]);

    const stat = (await call("$stat", [uri("notes.txt")])) as {
      type: number;
      size: number;
      ctime: number;
      mtime: number;
    };

    expect(stat.type).toBe(1);
    expect(stat.size).toBe(5);
    expect(stat.mtime).toBeGreaterThan(0);
    expect(stat.ctime).toBeGreaterThan(0);
  });

  it("refuses a URI that names no path inside the workspace", async () => {
    const outside: UriComponents = {
      ...root,
      path: "/elsewhere/secret.txt",
    };
    const traversal: UriComponents = { ...root, path: "/workspace/../x" };
    const otherScheme: UriComponents = {
      ...root,
      scheme: "vscode-remote",
      path: "/workspace/notes.txt",
    };

    for (const refused of [outside, traversal, otherScheme]) {
      await expect(call("$readFile", [refused])).rejects.toMatchObject({
        name: "NoPermissions",
      });
    }
    await expect(
      call("$writeFile", [outside, encodeUtf8("x")]),
    ).rejects.toThrow(FileSystemError);
    expect(workspace.paths()).toEqual([]);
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

  it("refuses a write that carries no content", async () => {
    await expect(
      call("$writeFile", [uri("notes.txt"), "hello"]),
    ).rejects.toThrow(/content/);
  });

  it("leaves the calls it does not implement to the unsupported policy", () => {
    const registry = new ServiceRegistry();
    const calls = new UnimplementedCalls();
    const dispatch = createServiceDispatch(
      registry,
      createUnsupportedPolicy(calls),
    );
    registry.implement(
      "MainThreadFileSystem",
      services.handlers.MainThreadFileSystem,
    );

    expect(() =>
      dispatch(NID.MainThreadFileSystem, "$copy", [uri("a"), uri("b"), {}]),
    ).toThrow(UnsupportedCallError);
    expect(() =>
      dispatch(NID.MainThreadFileSystem, "$rename", [uri("a"), uri("b"), {}]),
    ).toThrow(UnsupportedCallError);

    expect(
      calls.unsupported().map((call) => `${call.service}.${call.method}`),
    ).toEqual(["MainThreadFileSystem.$copy", "MainThreadFileSystem.$rename"]);
  });

  it("answers over the call protocol, writing and reading buffers", async () => {
    const { host, peer } = connectHost();
    const registry = new ServiceRegistry();
    createHostRpc(
      host,
      createServiceDispatch(
        registry,
        createUnsupportedPolicy(new UnimplementedCalls()),
      ),
    );
    registry.implement(
      "MainThreadFileSystem",
      services.handlers.MainThreadFileSystem,
    );

    const replies: Frame[] = [];
    let running = true;
    void (async () => {
      while (running) {
        let frame: Frame;
        try {
          frame = await peer.nextFrame(20);
        } catch {
          continue;
        }
        if (frame.type === REQUEST) peer.replyEmpty(frame.requestId);
        else replies.push(frame);
      }
    })();

    const writeId = peer.requestMixed(NID.MainThreadFileSystem, "$writeFile", [
      uri("notes.txt"),
      encodeUtf8("hello"),
    ]);
    await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === writeId && frame.type === REPLY_OK_EMPTY,
      ),
    );

    const readId = peer.request(NID.MainThreadFileSystem, "$readFile", [
      uri("notes.txt"),
    ]);
    const reply = await waitFor(() =>
      replies.find(
        (frame) => frame.requestId === readId && frame.type === REPLY_OK_BUFFER,
      ),
    );
    running = false;

    expect(decodeUtf8(reply.body, 4, 4 + readU32BE(reply.body, 0))).toBe(
      "hello",
    );
    expect(decodeUtf8(await workspace.readFile("notes.txt"))).toBe("hello");
  });
});
