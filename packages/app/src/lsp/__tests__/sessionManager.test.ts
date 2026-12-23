import { describe, expect, it, vi } from "vitest";

import type { LspSessionRequest } from "../sessionManager";
import { LSP_SESSION_LOG_CAPACITY, LspSessionManager } from "../sessionManager";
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

function setup(options: { failConnectFrom?: number } = {}) {
  const sockets: MockSocket[] = [];
  const clients: FakeClient[] = [];
  const connects: Array<{ presetId: string; path: string }> = [];
  const toastError =
    vi.fn<(title: string, options?: { description?: string }) => void>();
  const manager = new LspSessionManager({
    connect: (presetId, path) => {
      connects.push({ presetId, path });
      if (
        options.failConnectFrom !== undefined &&
        connects.length >= options.failConnectFrom
      ) {
        throw new Error("socket refused");
      }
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

// Session observation (add-dock-status-bar, task 4.1): the status bar reads
// the manager instead of mirroring it, so the view must be enumerable,
// referentially stable, and published on every change.
describe("LspSessionManager session observation", () => {
  it("enumerates every live session with preset, root, and editors", async () => {
    const harness = setup();
    await openSession(harness, "repo/src/a.rs");
    harness.manager.acquire(request("repo/src/b.rs"));
    await flush();
    const other = harness.manager.acquire(request("lib/src/other.rs"));
    harness.sockets[1].ready("/srv/workspace/lib", "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();

    expect(harness.manager.getSessions()).toEqual([
      {
        presetId: RUST,
        root: "/srv/workspace/repo",
        phase: "ready",
        documents: ["repo/src/a.rs", "repo/src/b.rs"],
        log: [],
        failure: null,
      },
      {
        presetId: RUST,
        root: "/srv/workspace/lib",
        phase: "ready",
        documents: ["lib/src/other.rs"],
        log: [],
        failure: null,
      },
    ]);
    other.release();
  });

  it("publishes a connecting session before its root is known", () => {
    const harness = setup();
    harness.manager.acquire(request("repo/src/a.rs"));

    expect(harness.manager.getSessions()).toEqual([
      {
        presetId: RUST,
        root: null,
        phase: "connecting",
        documents: ["repo/src/a.rs"],
        log: [],
        failure: null,
      },
    ]);
  });

  it("notifies observers across connect, ready, and exit", async () => {
    const harness = setup();
    const listener = vi.fn();
    harness.manager.subscribeSessions(listener);

    const handle = harness.manager.acquire(request("repo/src/a.rs"));
    expect(listener).toHaveBeenCalled();
    expect(harness.manager.getSessions()[0].phase).toBe("connecting");

    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    expect(harness.manager.getSessions()[0].phase).toBe("initializing");

    harness.clients[0].resolveReady();
    await flush();
    expect(harness.manager.getSessions()[0].phase).toBe("ready");

    const before = listener.mock.calls.length;
    harness.sockets[0].exit(1, null, "boom");
    expect(listener.mock.calls.length).toBeGreaterThan(before);
    expect(harness.manager.getSessions()[0].phase).toBe("dead");
    expect(handle.getSnapshot().status).toBe("dead");
  });

  it("keeps the snapshot identity stable until something changes", async () => {
    const harness = setup();
    await openSession(harness, "repo/src/a.rs");
    const snapshot = harness.manager.getSessions();
    expect(harness.manager.getSessions()).toBe(snapshot);

    harness.manager.acquire(request("repo/src/b.rs"));
    await flush();
    expect(harness.manager.getSessions()).not.toBe(snapshot);
  });

  it("stops notifying once the observer unsubscribes", async () => {
    const harness = setup();
    const listener = vi.fn();
    const unsubscribe = harness.manager.subscribeSessions(listener);
    unsubscribe();

    await openSession(harness, "repo/src/a.rs");
    expect(listener).not.toHaveBeenCalled();
  });

  it("never publishes a duplicate that merged into the canonical session", async () => {
    const harness = setup();
    harness.manager.acquire(request("repo/a.rs"));
    harness.manager.acquire(request("repo/b.rs"));
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();
    expect(harness.manager.getSessions()).toHaveLength(2);

    harness.sockets[1].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();

    const views = harness.manager.getSessions();
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({
      root: "/srv/workspace/repo",
      phase: "ready",
      documents: ["repo/a.rs", "repo/b.rs"],
    });
  });

  it("keeps a dead session enumerable until a replacement takes its key", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    first.socket.exit(1, null, "boom");
    expect(harness.manager.getSessions()[0]).toMatchObject({
      root: "/srv/workspace/repo",
      phase: "dead",
      documents: ["repo/src/a.rs"],
    });

    const replacement = harness.manager.acquire(request("repo/src/a.rs"));
    harness.sockets[1].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();

    const views = harness.manager.getSessions();
    expect(views).toHaveLength(1);
    expect(views[0]).toMatchObject({ phase: "ready" });
    expect(replacement.getSnapshot().status).toBe("ready");
  });

  it("forgets a released session and clears the view on disposal", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/a.rs");
    handle.release();
    expect(harness.manager.getSessions()).toEqual([]);

    await openSession(harness, "repo/src/b.rs");
    harness.manager.dispose();
    expect(harness.manager.getSessions()).toEqual([]);
  });
});

// The per-session log buffer (add-dock-status-bar, task 4.1): child stderr
// frames and the server's own messages, bounded and readable after death.
describe("LspSessionManager session log", () => {
  it("accumulates stderr log frames in arrival order", async () => {
    const harness = setup();
    const { socket } = await openSession(harness, "repo/src/a.rs");

    socket.log("first line\n");
    socket.log("second line\n");

    expect(harness.manager.getSessions()[0].log).toEqual([
      { source: "stderr", text: "first line\n", at: expect.any(Number) },
      { source: "stderr", text: "second line\n", at: expect.any(Number) },
    ]);
  });

  it("carries stderr logged before the ready frame to the session key", async () => {
    const harness = setup();
    harness.manager.acquire(request("repo/src/a.rs"));
    harness.sockets[0].log("starting up\n");
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();

    const view = harness.manager.getSessions()[0];
    expect(view.root).toBe("/srv/workspace/repo");
    expect(view.log.map((entry) => entry.text)).toEqual(["starting up\n"]);
  });

  it("records the server's logMessage and showMessage, not other notifications", async () => {
    const harness = setup();
    const { client } = await openSession(harness, "repo/src/a.rs");

    client.emitServerMessage("window/logMessage", {
      type: 3,
      message: "indexing workspace",
    });
    client.emitServerMessage("window/showMessage", {
      type: 2,
      message: "reload required",
    });
    client.emitServerMessage("$/progress", { token: 1, value: {} });
    client.emitServerMessage("window/logMessage", { type: 3 });

    expect(harness.manager.getSessions()[0].log).toEqual([
      { source: "server", text: "indexing workspace", at: expect.any(Number) },
      { source: "server", text: "reload required", at: expect.any(Number) },
    ]);
  });

  it("collects status bar entries, sorts them, and removes disposed ones", async () => {
    const harness = setup();
    const { client } = await openSession(harness, "repo/src/a.rs");
    const path = "repo/src/a.rs";

    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 1,
      text: "right",
      alignment: "right",
      priority: 5,
      command: null,
    });
    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 2,
      text: "left low",
      alignment: "left",
      priority: 1,
      command: null,
    });
    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 3,
      text: "left high",
      alignment: "left",
      priority: 9,
      command: { id: "ext.cmd", title: "Run" },
    });

    expect(
      harness.manager.statusBarEntriesFor(RUST, path).map((e) => e.entryId),
    ).toEqual([3, 2, 1]);

    client.emitServerMessage("ttyx/statusBar/disposeEntry", { entryId: 2 });
    expect(
      harness.manager.statusBarEntriesFor(RUST, path).map((e) => e.entryId),
    ).toEqual([3, 1]);
  });

  it("keeps an entry's tooltip markdown and the trust it declared", async () => {
    const harness = setup();
    const { client } = await openSession(harness, "repo/src/a.rs");
    const path = "repo/src/a.rs";

    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 1,
      text: "trusted",
      alignment: "left",
      priority: 0,
      command: null,
      tooltip: {
        markdown: '[Run](command:ext.cmd "Run it")',
        trusted: true,
        trustedCommands: null,
      },
    });
    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 2,
      text: "scoped",
      alignment: "left",
      priority: 0,
      command: null,
      tooltip: {
        markdown: "[Run](command:ext.cmd)",
        trusted: false,
        trustedCommands: ["ext.cmd", 7],
      },
    });
    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 3,
      text: "none",
      alignment: "left",
      priority: 0,
      command: null,
    });

    const entries = harness.manager.statusBarEntriesFor(RUST, path);
    expect(entries[0]?.tooltip).toEqual({
      markdown: '[Run](command:ext.cmd "Run it")',
      trusted: true,
      trustedCommands: null,
    });
    expect(entries[1]?.tooltip).toEqual({
      markdown: "[Run](command:ext.cmd)",
      trusted: false,
      trustedCommands: ["ext.cmd"],
    });
    expect(entries[2]?.tooltip).toBeNull();
  });

  it("activating a status item sends its command over the transport", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness, "repo/src/a.rs");
    const path = "repo/src/a.rs";
    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 1,
      text: "run",
      alignment: "left",
      priority: 0,
      command: { id: "ext.cmd", arguments: ["x"] },
    });
    socket.sent.length = 0;

    harness.manager.activateStatusBarCommand(RUST, path, {
      id: "ext.cmd",
      arguments: ["x"],
    });
    expect(socket.sent).toEqual([
      JSON.stringify({
        jsonrpc: "2.0",
        method: "ttyx/statusBar/activate",
        params: { command: { id: "ext.cmd", arguments: ["x"] } },
      }),
    ]);
  });

  it("clears status bar entries when the session dies", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness, "repo/src/a.rs");
    client.emitServerMessage("ttyx/statusBar/setEntry", {
      entryId: 1,
      text: "gone soon",
      alignment: "left",
      priority: 0,
      command: null,
    });
    expect(
      harness.manager.statusBarEntriesFor(RUST, "repo/src/a.rs"),
    ).toHaveLength(1);

    socket.exit(1, null, "");
    expect(
      harness.manager.statusBarEntriesFor(RUST, "repo/src/a.rs"),
    ).toHaveLength(0);
  });

  it("collects registered commands and drops unregistered ones", async () => {
    const harness = setup();
    const { client } = await openSession(harness, "repo/src/a.rs");

    client.emitServerMessage("ttyx/commands/register", {
      id: "ext.one",
      extensionId: "fixture.language",
    });
    client.emitServerMessage("ttyx/commands/register", { id: "ext.two" });
    client.emitServerMessage("ttyx/commands/register", { extensionId: "x" });

    const commands = harness.manager.extensionCommands();
    expect(commands).toEqual([
      { id: "ext.one", extensionId: "fixture.language" },
      { id: "ext.two", extensionId: undefined },
    ]);
    // An unrelated publish must not invalidate the list observers compare.
    client.emitServerMessage("window/logMessage", { type: 3, message: "hi" });
    expect(harness.manager.extensionCommands()).toBe(commands);

    client.emitServerMessage("ttyx/commands/unregister", { id: "ext.one" });
    expect(
      harness.manager.extensionCommands().map((command) => command.id),
    ).toEqual(["ext.two"]);
  });

  it("lists a command once when two sessions register the same id", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    first.client.emitServerMessage("ttyx/commands/register", { id: "ext.cmd" });
    const second = await openSession(harness, "other/src/b.rs");
    second.client.emitServerMessage("ttyx/commands/register", {
      id: "ext.cmd",
    });

    expect(harness.manager.extensionCommands()).toEqual([
      { id: "ext.cmd", extensionId: undefined },
    ]);
  });

  it("executes a registered command and resolves with the extension's result", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness, "repo/src/a.rs");
    client.emitServerMessage("ttyx/commands/register", { id: "ext.cmd" });
    socket.sent.length = 0;

    const running = harness.manager.executeExtensionCommand("ext.cmd", ["x"]);
    const frame = JSON.parse(socket.sent[0] ?? "{}");
    expect(frame).toMatchObject({
      jsonrpc: "2.0",
      method: "ttyx/commands/execute",
      params: { id: "ext.cmd", arguments: ["x"] },
    });
    // A string id keeps the answer invisible to the kit's JSON-RPC engine.
    expect(typeof frame.id).toBe("string");

    socket.frame({ jsonrpc: "2.0", id: frame.id, result: { ok: true } });
    await expect(running).resolves.toEqual({ ok: true });
  });

  it("rejects with the extension host's message when a command fails", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness, "repo/src/a.rs");
    client.emitServerMessage("ttyx/commands/register", { id: "ext.cmd" });
    socket.sent.length = 0;

    const running = harness.manager.executeExtensionCommand("ext.cmd");
    const frame = JSON.parse(socket.sent[0] ?? "{}");
    socket.frame({
      jsonrpc: "2.0",
      id: frame.id,
      error: { code: -32603, message: "the command blew up" },
    });

    await expect(running).rejects.toThrow("the command blew up");
  });

  it("refuses a command no session registered", async () => {
    const harness = setup();
    await openSession(harness, "repo/src/a.rs");

    await expect(
      harness.manager.executeExtensionCommand("ext.missing"),
    ).rejects.toThrow(/ext\.missing/);
  });

  it("drops a dead session's commands and rejects its pending execution", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness, "repo/src/a.rs");
    client.emitServerMessage("ttyx/commands/register", { id: "ext.cmd" });

    const running = harness.manager.executeExtensionCommand("ext.cmd");
    socket.exit(1, null, "");

    await expect(running).rejects.toThrow(/session ended/i);
    expect(harness.manager.extensionCommands()).toEqual([]);
  });

  it("drops the oldest entries past the buffer capacity", async () => {
    const harness = setup();
    const { socket } = await openSession(harness, "repo/src/a.rs");
    const total = LSP_SESSION_LOG_CAPACITY + 5;
    for (let index = 0; index < total; index += 1) {
      socket.log(`line ${index}`);
    }

    const log = harness.manager.getSessions()[0].log;
    expect(log).toHaveLength(LSP_SESSION_LOG_CAPACITY);
    expect(log[0].text).toBe("line 5");
    expect(log[log.length - 1].text).toBe(`line ${total - 1}`);
  });

  it("keeps the log readable after the session dies", async () => {
    const harness = setup();
    const { socket, client } = await openSession(harness, "repo/src/a.rs");
    socket.log("before the crash\n");
    client.emitServerMessage("window/logMessage", { type: 1, message: "oops" });

    socket.exit(1, null, "before the crash\n");

    const view = harness.manager.getSessions()[0];
    expect(view.phase).toBe("dead");
    expect(view.log.map((entry) => entry.text)).toEqual([
      "before the crash\n",
      "oops",
    ]);
  });

  it("keeps the exit tail when no stderr was streamed", async () => {
    const harness = setup();
    const { socket } = await openSession(harness, "repo/src/a.rs");

    socket.exit(1, null, "extension host session ended");

    expect(harness.manager.getSessions()[0].log).toEqual([
      {
        source: "stderr",
        text: "extension host session ended",
        at: expect.any(Number),
      },
    ]);
  });

  it("moves a merged duplicate's log into the canonical session", async () => {
    const harness = setup();
    harness.manager.acquire(request("repo/a.rs"));
    harness.manager.acquire(request("repo/b.rs"));
    harness.sockets[0].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();
    harness.sockets[1].log("from the duplicate\n");

    harness.sockets[1].ready("/srv/workspace/repo", "/srv/workspace");
    await flush();

    const views = harness.manager.getSessions();
    expect(views).toHaveLength(1);
    expect(views[0].log.map((entry) => entry.text)).toEqual([
      "from the duplicate\n",
    ]);
  });

  it("notifies observers when the log grows", async () => {
    const harness = setup();
    const { socket } = await openSession(harness, "repo/src/a.rs");
    const listener = vi.fn();
    harness.manager.subscribeSessions(listener);

    socket.log("a line\n");

    expect(listener).toHaveBeenCalled();
  });
});

// Session control (add-dock-status-bar, task 4.2): restart, stop, and start
// drive the same socket lifecycle the editors do, so handle identity — and
// every editor's subscription — survives a replacement.
describe("LspSessionManager session control", () => {
  const ROOT = "/srv/workspace/repo";

  it("restart rebinds every attached handle to the replacement", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    const second = harness.manager.acquire(request("repo/src/b.rs"));
    await flush();

    expect(harness.manager.restart(RUST, ROOT)).toBe(true);
    expect(first.socket.closeCalls).toHaveLength(1);
    expect(harness.connects).toHaveLength(2);
    expect(first.handle.getSnapshot().status).toBe("connecting");
    expect(second.getSnapshot().status).toBe("connecting");

    harness.sockets[1].ready(ROOT, "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();

    expect(first.handle.getSnapshot()).toEqual({
      status: "ready",
      binding: harness.clients[1].documents[0],
    });
    expect(second.getSnapshot()).toEqual({
      status: "ready",
      binding: harness.clients[1].documents[1],
    });
    expect(
      harness.clients[1].documents.map((doc) => doc.options.documentUri),
    ).toEqual([
      "file:///srv/workspace/repo/src/a.rs",
      "file:///srv/workspace/repo/src/b.rs",
    ]);
    // The replacement keeps the preset's initialize options.
    expect(harness.clients[1].options.initializationOptions).toEqual({
      linkedProjects: ["/srv/repo/Cargo.toml"],
    });
    expect(harness.manager.getSessions()).toHaveLength(1);
    expect(harness.manager.getSessions()[0]).toMatchObject({
      root: ROOT,
      phase: "ready",
      documents: ["repo/src/a.rs", "repo/src/b.rs"],
    });
    expect(harness.toastError).not.toHaveBeenCalled();
  });

  it("restart revives a dead session on the same handle", async () => {
    const harness = setup();
    const { handle, socket } = await openSession(harness, "repo/src/a.rs");
    socket.exit(1, null, "boom");
    expect(handle.getSnapshot().status).toBe("dead");

    expect(harness.manager.restart(RUST, ROOT)).toBe(true);
    harness.sockets[1].ready(ROOT, "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();

    expect(handle.getSnapshot().status).toBe("ready");
    expect(harness.manager.getSessions()[0]).toMatchObject({
      phase: "ready",
      failure: null,
    });
  });

  it("reports a replacement that cannot connect and leaves editors syntax-only", async () => {
    const harness = setup({ failConnectFrom: 2 });
    const { handle } = await openSession(harness, "repo/src/a.rs");

    expect(harness.manager.restart(RUST, ROOT)).toBe(false);

    expect(handle.getSnapshot()).toEqual({ status: "dead", binding: null });
    const view = harness.manager.getSessions()[0];
    expect(view.phase).toBe("dead");
    expect(view.failure).toEqual(expect.any(String));
    expect(view.failure).not.toBeNull();
  });

  it("reports a replacement the bridge refuses", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/a.rs");
    harness.manager.restart(RUST, ROOT);

    harness.sockets[1].errorFrame("spawn_failed", "command not found");

    expect(handle.getSnapshot().status).toBe("dead");
    expect(harness.manager.getSessions()[0]).toMatchObject({
      phase: "dead",
      failure: "command not found",
    });
  });

  it("stop ends the session, detaches its editors, and keeps it stopped", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    const second = harness.manager.acquire(request("repo/src/b.rs"));
    await flush();

    expect(harness.manager.stop(RUST, ROOT)).toBe(true);

    expect(first.socket.closeCalls).toHaveLength(1);
    expect(first.handle.getSnapshot()).toEqual({
      status: "dead",
      binding: null,
    });
    expect(second.getSnapshot()).toEqual({ status: "dead", binding: null });
    expect(harness.manager.getSessions()[0]).toMatchObject({
      phase: "stopped",
      root: ROOT,
    });
    expect(harness.manager.isStoppedForDocument(RUST, "repo/src/c.rs")).toBe(
      true,
    );
    expect(harness.manager.isStoppedForDocument(RUST, "lib/src/c.rs")).toBe(
      false,
    );
    expect(harness.toastError).not.toHaveBeenCalled();
  });

  it("start reattaches the editors still open on a stopped session", async () => {
    const harness = setup();
    const first = await openSession(harness, "repo/src/a.rs");
    const second = harness.manager.acquire(request("repo/src/b.rs"));
    await flush();
    harness.manager.stop(RUST, ROOT);

    expect(harness.manager.start(RUST, ROOT)).toBe(true);
    expect(harness.manager.isStoppedForDocument(RUST, "repo/src/c.rs")).toBe(
      false,
    );
    harness.sockets[1].ready(ROOT, "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();

    expect(first.handle.getSnapshot().status).toBe("ready");
    expect(second.getSnapshot().status).toBe("ready");
    expect(harness.manager.getSessions()[0]).toMatchObject({
      phase: "ready",
      documents: ["repo/src/a.rs", "repo/src/b.rs"],
    });
  });

  it("start with no editor left only lifts the stop", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/a.rs");
    harness.manager.stop(RUST, ROOT);
    handle.release();

    expect(harness.manager.start(RUST, ROOT)).toBe(true);
    expect(harness.connects).toHaveLength(1);
    expect(harness.manager.isStoppedForDocument(RUST, "repo/src/a.rs")).toBe(
      false,
    );

    const reopened = harness.manager.acquire(request("repo/src/a.rs"));
    expect(harness.connects).toHaveLength(2);
    reopened.release();
  });

  it("declines control of a session it does not know", () => {
    const harness = setup();
    expect(harness.manager.restart(RUST, ROOT)).toBe(false);
    expect(harness.manager.stop(RUST, ROOT)).toBe(false);
    expect(harness.manager.start(RUST, ROOT)).toBe(false);
    expect(harness.manager.isStoppedForDocument(RUST, "repo/a.rs")).toBe(false);
  });

  it("forgets the stopped state on disposal, as a reload does", async () => {
    const harness = setup();
    await openSession(harness, "repo/src/a.rs");
    harness.manager.stop(RUST, ROOT);
    expect(harness.manager.isStoppedForDocument(RUST, "repo/src/b.rs")).toBe(
      true,
    );

    harness.manager.dispose();

    expect(harness.manager.isStoppedForDocument(RUST, "repo/src/b.rs")).toBe(
      false,
    );
    expect(harness.manager.getSessions()).toEqual([]);
  });
});

// The status item reads the session serving the focused file through the same
// map the attach path uses, including a stopped one whose editors let go.
describe("LspSessionManager sessionForDocument", () => {
  const ROOT = "/srv/workspace/repo";

  it("finds the session by attached document before its root is known", () => {
    const harness = setup();
    harness.manager.acquire(request("repo/src/a.rs"));
    expect(harness.manager.sessionForDocument(RUST, "repo/src/a.rs")).toEqual({
      presetId: RUST,
      root: null,
      phase: "connecting",
      documents: ["repo/src/a.rs"],
      log: [],
      failure: null,
    });
    expect(
      harness.manager.sessionForDocument(RUST, "repo/src/b.rs"),
    ).toBeNull();
    expect(
      harness.manager.sessionForDocument("other", "repo/src/a.rs"),
    ).toBeNull();
  });

  it("answers for a file under its root, tightest root first", async () => {
    const harness = setup();
    // The deep project spawns first: the wider root would otherwise join it.
    harness.manager.acquire(request("repo/nested/src/b.rs"));
    harness.sockets[0].ready(`${ROOT}/nested`, "/srv/workspace");
    await flush();
    harness.clients[0].resolveReady();
    await flush();
    harness.manager.acquire(request("repo/src/a.rs"));
    harness.sockets[1].ready(ROOT, "/srv/workspace");
    await flush();
    harness.clients[1].resolveReady();
    await flush();
    expect(harness.connects).toHaveLength(2);

    expect(
      harness.manager.sessionForDocument(RUST, "repo/nested/src/c.rs")?.root,
    ).toBe(`${ROOT}/nested`);
    expect(
      harness.manager.sessionForDocument(RUST, "repo/src/c.rs")?.root,
    ).toBe(ROOT);
  });

  it("keeps answering for a stopped session after its editors let go", async () => {
    const harness = setup();
    const { handle } = await openSession(harness, "repo/src/a.rs");
    harness.manager.stop(RUST, ROOT);
    handle.release();

    expect(harness.manager.sessionForDocument(RUST, "repo/src/b.rs")).toEqual({
      presetId: RUST,
      root: ROOT,
      phase: "stopped",
      documents: [],
      log: [],
      failure: null,
    });
  });

  it("hides the session a replacement is taking over", async () => {
    const harness = setup();
    await openSession(harness, "repo/src/a.rs");
    harness.manager.restart(RUST, ROOT);

    const view = harness.manager.sessionForDocument(RUST, "repo/src/a.rs");
    expect(view?.phase).toBe("connecting");
    expect(view?.root).toBeNull();
  });
});
