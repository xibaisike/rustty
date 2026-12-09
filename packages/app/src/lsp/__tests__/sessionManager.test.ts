import { describe, expect, it, vi } from "vitest";

import type { LspSessionRequest } from "../sessionManager";
import { LspSessionManager } from "../sessionManager";
import { joinAbsolutePath, toFileUri } from "../uri";
import { type FakeBinding, FakeClient, flush, MockSocket } from "./testSupport";

const RUST = "rust-analyzer";

function request(path: string, overrides: Partial<LspSessionRequest> = {}) {
  return {
    presetId: RUST,
    path,
    lspLanguageId: "rust",
    initializationOptions: { linkedProjects: ["/srv/repo/Cargo.toml"] },
    ...overrides,
  } satisfies LspSessionRequest;
}

function setup() {
  const sockets: MockSocket[] = [];
  const clients: FakeClient[] = [];
  const connects: Array<{ presetId: string; path: string }> = [];
  const toastError =
    vi.fn<(title: string, options?: { description?: string }) => void>();
  const manager = new LspSessionManager({
    connect: (presetId, path) => {
      connects.push({ presetId, path });
      const socket = new MockSocket();
      sockets.push(socket);
      return socket;
    },
    createClient: (transport, options) => {
      const client = new FakeClient(transport, options);
      clients.push(client);
      return client;
    },
    toastError,
    clientInfo: { name: "ttyx-test", version: "0.0.0" },
  });
  return { manager, sockets, clients, connects, toastError };
}

/** Drives a fresh session through ready frame + successful initialize. */
async function openSession(
  harness: ReturnType<typeof setup>,
  path = "repo/src/main.rs",
) {
  const handle = harness.manager.acquire(request(path));
  const socket = harness.sockets[harness.sockets.length - 1];
  socket.ready("/srv/workspace/repo", "/srv/workspace");
  await flush();
  const client = harness.clients[harness.clients.length - 1];
  client.resolveReady();
  await flush();
  return { handle, socket, client };
}

describe("LspSessionManager", () => {
  it("spawns one socket and initializes from the ready frame", async () => {
    const harness = setup();
    const handle = harness.manager.acquire(request("src/main.rs"));

    // Only the workspace-relative request is known before `ready`.
    expect(harness.connects).toEqual([{ presetId: RUST, path: "src/main.rs" }]);
    expect(harness.clients).toHaveLength(0);
    expect(handle.getSnapshot()).toEqual({
      status: "connecting",
      binding: null,
    });

    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    expect(harness.clients).toHaveLength(1);
    const client = harness.clients[0];
    // Initialize is handed the server-reported root, never the socket query.
    expect(client.options.rootUri).toBe("file:///srv/workspace/repo");
    expect(client.options.workspaceFolders).toEqual([
      "file:///srv/workspace/repo",
    ]);
    expect(client.options.initializationOptions).toEqual({
      linkedProjects: ["/srv/repo/Cargo.toml"],
    });
    expect(client.options.clientInfo).toEqual({
      name: "ttyx-test",
      version: "0.0.0",
    });
    // Documents open only after the initialize result.
    expect(client.documents).toHaveLength(0);
    expect(handle.getSnapshot().status).toBe("connecting");

    client.resolveReady();
    await flush();

    expect(handle.getSnapshot()).toEqual({
      status: "ready",
      binding: client.documents[0],
    });
    // The document URI composes from the reported file root, not the root.
    expect(client.documents[0].options).toEqual({
      documentUri: "file:///srv/workspace/src/main.rs",
      languageId: "rust",
    });
  });

  it("joins an existing ready session for a file under its root", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");

    const second = harness.manager.acquire(request("repo/src/b.rs"));
    expect(harness.connects).toHaveLength(1);
    expect(harness.clients).toHaveLength(1);
    expect(harness.clients[0].documents).toHaveLength(2);
    expect(second.getSnapshot()).toEqual({
      status: "ready",
      binding: harness.clients[0].documents[1],
    });
    expect(harness.clients[0].documents[1].options).toEqual({
      documentUri: "file:///srv/workspace/repo/src/b.rs",
      languageId: "rust",
    });

    // Closing one editor leaves the shared session connected.
    first.handle.release();
    expect(harness.sockets[0].closeCalls).toEqual([]);
    expect(second.getSnapshot().status).toBe("ready");

    second.release();
    expect(harness.sockets[0].closeCalls).toHaveLength(1);
  });

  it("spawns a separate socket for a file outside the session root", async () => {
    const harness = setup();
    await openSession(harness, "repo/src/a.rs");

    const outside = harness.manager.acquire(request("lib/src/other.rs"));
    expect(harness.connects).toHaveLength(2);
    harness.sockets[1].ready("/srv/workspace/lib", "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();

    expect(outside.getSnapshot().status).toBe("ready");
    expect(harness.clients[1].documents[0].options.documentUri).toBe(
      "file:///srv/workspace/lib/src/other.rs",
    );
    outside.release();
    expect(harness.sockets[1].closeCalls).toHaveLength(1);
    // The first session is untouched by the second one's lifecycle.
    expect(harness.sockets[0].closeCalls).toEqual([]);
  });

  it("shares one provisional session while the ready frame is outstanding", async () => {
    const harness = setup();
    const first = harness.manager.acquire(request("src/main.rs"));
    const second = harness.manager.acquire(request("src/main.rs"));
    expect(harness.connects).toHaveLength(1);

    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();

    // One document URI has one binding, shared by both handles.
    expect(harness.clients[0].documents).toHaveLength(1);
    expect(first.getSnapshot().binding).toBe(harness.clients[0].documents[0]);
    expect(second.getSnapshot().binding).toBe(harness.clients[0].documents[0]);
    expect(first.getSnapshot().status).toBe("ready");
    expect(second.getSnapshot().status).toBe("ready");
  });

  it("disposes a shared document binding only after its last holder releases", async () => {
    const harness = setup();
    const first = harness.manager.acquire(request("src/main.rs"));
    const second = harness.manager.acquire(request("src/main.rs"));
    harness.sockets[0].ready("/srv/workspace", "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();

    const binding = harness.clients[0].documents[0];
    expect(harness.clients[0].documents).toHaveLength(1);
    expect(binding.disposeCalls).toBe(0);

    first.release();
    expect(binding.disposeCalls).toBe(0);
    expect(harness.sockets[0].closeCalls).toEqual([]);

    second.release();
    expect(binding.disposeCalls).toBe(1);
    expect(harness.sockets[0].closeCalls).toHaveLength(1);
  });

  it("joins a session that is still initializing", async () => {
    const harness = setup();
    const first = harness.manager.acquire(request("repo/src/a.rs"));
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    expect(harness.clients).toHaveLength(1);

    // The root is known while initialize is still in flight: join it.
    const second = harness.manager.acquire(request("repo/src/b.rs"));
    expect(harness.connects).toHaveLength(1);
    expect(second.getSnapshot().status).toBe("connecting");

    harness.clients[0].resolveReady();
    await flush();
    expect(harness.clients[0].documents).toHaveLength(2);
    expect(first.getSnapshot().status).toBe("ready");
    expect(second.getSnapshot().status).toBe("ready");
  });

  it("closes the socket exactly on the last release, without a toast", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    const second = harness.manager.acquire(request("repo/src/b.rs"));
    expect(harness.sockets).toHaveLength(1);
    await flush();
    const firstBinding = first.handle.getSnapshot()
      .binding as FakeBinding | null;
    const secondBinding = second.getSnapshot().binding as FakeBinding | null;
    if (!firstBinding || !secondBinding) throw new Error("expected bindings");

    first.handle.release();
    expect(harness.sockets[0].closeCalls).toEqual([]);
    expect(firstBinding.disposeCalls).toBe(1);
    first.handle.release(); // idempotent
    expect(harness.sockets[0].closeCalls).toEqual([]);

    second.release();
    expect(harness.sockets[0].closeCalls).toHaveLength(1);
    expect(harness.clients[0].disposeCalls).toBe(1);
    expect(secondBinding.disposeCalls).toBe(1);
    expect(harness.sockets[0].detached).toBe(true);

    // A late close event from our own shutdown must not toast.
    harness.sockets[0].drop();
    expect(harness.toastError).not.toHaveBeenCalled();
  });

  it("toasts the stderr tail and unbinds every editor on an exit frame", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    const second = harness.manager.acquire(request("repo/src/b.rs"));
    await flush();
    const firstBinding = first.handle.getSnapshot()
      .binding as FakeBinding | null;
    const secondBinding = second.getSnapshot().binding as FakeBinding | null;
    if (!firstBinding || !secondBinding) throw new Error("expected bindings");

    first.socket.exit(1, null, "error: toolchain 'stable' is not installed");

    expect(harness.toastError).toHaveBeenCalledTimes(1);
    expect(harness.toastError).toHaveBeenCalledWith("Language server exited", {
      description: "error: toolchain 'stable' is not installed",
    });
    expect(first.handle.getSnapshot()).toEqual({
      status: "dead",
      binding: null,
    });
    expect(second.getSnapshot()).toEqual({ status: "dead", binding: null });
    expect(firstBinding.disposeCalls).toBe(1);
    expect(secondBinding.disposeCalls).toBe(1);
    expect(harness.clients[0].disposeCalls).toBe(1);
    expect(first.socket.closeCalls).toHaveLength(1);

    // Editors released after the death must not trigger a second cleanup.
    first.handle.release();
    second.release();
    expect(first.socket.closeCalls).toHaveLength(1);
    expect(harness.toastError).toHaveBeenCalledTimes(1);
  });

  it("marks the session dead without a toast on an error frame", async () => {
    const harness = setup();
    const handle = harness.manager.acquire(request("src/main.rs"));

    harness.sockets[0].errorFrame("unknown_preset", "no such preset");

    expect(handle.getSnapshot()).toEqual({ status: "dead", binding: null });
    expect(harness.clients).toHaveLength(0);
    expect(harness.toastError).not.toHaveBeenCalled();
    expect(harness.sockets[0].closeCalls).toHaveLength(1);
  });

  it("degrades silently when initialize fails", async () => {
    const harness = setup();
    const handle = harness.manager.acquire(request("src/main.rs"));
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[0].rejectReady(new Error("initialize failed"));
    await flush();

    expect(handle.getSnapshot()).toEqual({ status: "dead", binding: null });
    expect(harness.toastError).not.toHaveBeenCalled();
    expect(harness.clients[0].disposeCalls).toBe(1);
  });

  it("degrades silently when the socket drops before initialize finishes", async () => {
    const harness = setup();
    const handle = harness.manager.acquire(request("src/main.rs"));
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();

    harness.sockets[0].drop();

    expect(handle.getSnapshot().status).toBe("dead");
    expect(harness.clients[0].disposeCalls).toBe(1);
    expect(harness.toastError).not.toHaveBeenCalled();
  });

  it("joins duplicate roots: one session survives, the duplicate closes", async () => {
    const harness = setup();
    const first = harness.manager.acquire(request("repo/a.rs"));
    const duplicate = harness.manager.acquire(request("repo/b.rs"));
    expect(harness.connects).toHaveLength(2);

    // The first socket becomes the canonical session for the root.
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();

    // The second resolves to the same root: it must be closed, its editor
    // adopted by the winner, without a second client ever initializing.
    harness.sockets[1].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    expect(harness.sockets[1].closeCalls).toHaveLength(1);
    expect(harness.clients).toHaveLength(1);
    expect(harness.clients[0].documents).toHaveLength(2);
    expect(duplicate.getSnapshot()).toEqual({
      status: "ready",
      binding: harness.clients[0].documents[1],
    });
    expect(
      (duplicate.getSnapshot().binding as FakeBinding | null)?.options
        .documentUri,
    ).toBe("file:///srv/workspace/repo/b.rs");
    expect(harness.toastError).not.toHaveBeenCalled();

    // Both editors now refcount the winning session.
    first.release();
    expect(harness.sockets[0].closeCalls).toEqual([]);
    duplicate.release();
    expect(harness.sockets[0].closeCalls).toHaveLength(1);
    expect(harness.sockets[1].closeCalls).toHaveLength(1);
  });

  it("forwards notifySaved only once the document is bound", async () => {
    const harness = setup();
    const handle = harness.manager.acquire(request("src/main.rs"));
    handle.notifySaved();
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    handle.notifySaved(); // initialize still pending: not bound yet
    harness.clients[0].resolveReady();
    await flush();

    handle.notifySaved();
    const binding = handle.getSnapshot().binding as FakeBinding | null;
    if (!binding) throw new Error("expected a binding");
    expect((binding as FakeBinding).saveCalls).toBe(1);
    expect(harness.sockets[0].sent).toEqual([]);
  });

  it("returns released handles for acquires after disposal", async () => {
    const harness = setup();
    harness.manager.dispose();

    const handle = harness.manager.acquire(request("src/main.rs"));
    expect(handle.getSnapshot().status).toBe("released");
    expect(harness.connects).toHaveLength(0);
    handle.release();
  });

  it("disposes live sessions without toasts", async () => {
    const harness = setup();
    await openSession(harness, "src/a.rs");
    const other = await (async () => {
      const handle = harness.manager.acquire(request("lib/b.rs"));
      harness.sockets[1].ready("/srv/workspace/lib", "/srv/workspace");
      await flush();
      harness.clients[1].resolveReady();
      await flush();
      return handle;
    })();

    harness.manager.dispose();

    expect(harness.toastError).not.toHaveBeenCalled();
    expect(harness.sockets[0].closeCalls).toHaveLength(1);
    expect(harness.sockets[1].closeCalls).toHaveLength(1);
    expect(harness.clients[0].disposeCalls).toBe(1);
    expect(harness.clients[1].disposeCalls).toBe(1);
    expect(other.getSnapshot().status).toBe("released");
  });
});

// URI → workspace-path resolution (fix-lsp-definition-navigation, task 2.1):
// the inverse of the document-URI builder, scoped to the handle's session.
describe("LspSessionManager workspacePathForUri", () => {
  it("round-trips the document-URI builder", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/main.rs");
    expect(
      harness.manager.workspacePathForUri(
        handle,
        "file:///srv/workspace/repo/src/main.rs",
      ),
    ).toBe("repo/src/main.rs");
  });

  it("decodes percent-encoded segments and spaces", async () => {
    const harness = setup();
    const path = "repo/src/my file.ts";
    const { handle } = await openSession(harness, path);
    const uri = toFileUri(joinAbsolutePath("/srv/workspace", path));
    expect(uri).toBe("file:///srv/workspace/repo/src/my%20file.ts");
    expect(harness.manager.workspacePathForUri(handle, uri)).toBe(path);
  });

  it("declines URIs outside the file root, including traversal", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/main.rs");
    expect(
      harness.manager.workspacePathForUri(handle, "file:///etc/passwd"),
    ).toBeNull();
    expect(
      harness.manager.workspacePathForUri(
        handle,
        "file:///srv/workspace/../etc/passwd",
      ),
    ).toBeNull();
    expect(
      harness.manager.workspacePathForUri(
        handle,
        "file:///srv/workspace-other/repo/src/main.rs",
      ),
    ).toBeNull();
  });

  it("declines before the ready frame reports the file root", () => {
    const harness = setup();
    const handle = harness.manager.acquire(request("src/main.rs"));
    expect(
      harness.manager.workspacePathForUri(
        handle,
        "file:///srv/workspace/src/main.rs",
      ),
    ).toBeNull();
  });

  it("declines released handles, foreign schemes, and malformed escapes", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/main.rs");
    expect(
      harness.manager.workspacePathForUri(handle, "https://example.com/a.rs"),
    ).toBeNull();
    expect(
      harness.manager.workspacePathForUri(
        handle,
        "file:///srv/workspace/repo/%zz.rs",
      ),
    ).toBeNull();
    handle.release();
    expect(
      harness.manager.workspacePathForUri(
        handle,
        "file:///srv/workspace/repo/src/main.rs",
      ),
    ).toBeNull();
  });
});
