import type { HostKind, HostSession } from "@ttyx/extension-host";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FakeClient, flush, MockSocket } from "../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../lsp/sessionManager";
import type { VscodeStatus } from "../../utils/vscodeApi";
import {
  __resetExtensionHostForTests,
  createExtensionHostSessions,
  extensionHostExtensionsRoot,
  loadExtensionHostFlag,
} from "../hostSessions";

vi.mock("../../utils/vscodeApi", () => ({
  fetchVscodeStatus: vi.fn(),
}));

const { fetchVscodeStatus } = await import("../../utils/vscodeApi");
const fetchStatus = vi.mocked(fetchVscodeStatus);

function status(browserExtensionHost?: boolean): VscodeStatus {
  return {
    configured: true,
    state: "running",
    pid: 4242,
    baseUrl: "http://127.0.0.1:9000",
    relayAddress: "127.0.0.1:9001",
    restarts: 0,
    lastError: null,
    ...(browserExtensionHost === undefined ? {} : { browserExtensionHost }),
  };
}

function fakeSession(kind: HostKind): HostSession {
  return {
    id: `${kind}-1`,
    kind,
    end: vi.fn(),
    ended: new Promise<string>(() => {}),
  };
}

function languageHarness() {
  const sockets: MockSocket[] = [];
  const clients: FakeClient[] = [];
  const manager = new LspSessionManager({
    connect: () => {
      const socket = new MockSocket();
      sockets.push(socket);
      return socket;
    },
    createClient: (transport, options) => {
      const client = new FakeClient(transport, options);
      clients.push(client);
      return client;
    },
    toastError: vi.fn(),
    clientInfo: { name: "ttyx-test" },
  });
  return { manager, sockets, clients };
}

/** Drives a language session through its ready frame and initialize. */
async function openLanguageSession(
  harness: ReturnType<typeof languageHarness>,
) {
  const handle = harness.manager.acquire({
    presetId: "rust-analyzer",
    path: "repo/src/main.rs",
    lspLanguageId: "rust",
    initializationOptions: null,
  });
  const socket = harness.sockets[harness.sockets.length - 1];
  socket.ready("/srv/workspace/repo", "/srv/workspace");
  await flush();
  harness.clients[harness.clients.length - 1].resolveReady();
  await flush();
  return { handle, socket };
}

beforeEach(() => {
  __resetExtensionHostForTests();
  fetchStatus.mockReset();
});

describe("extension-host sessions", () => {
  it("attaches nothing while the server's flag is off", async () => {
    fetchStatus.mockResolvedValue(status(false));
    await loadExtensionHostFlag();
    const create = vi.fn(() => fakeSession("worker"));
    const sessions = createExtensionHostSessions({ create });

    expect(await sessions.start("worker")).toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(sessions.list()).toEqual([]);
  });

  it("attaches a session once the server's flag is on", async () => {
    fetchStatus.mockResolvedValue(status(true));
    await loadExtensionHostFlag();
    const create = vi.fn(() => fakeSession("worker"));
    const sessions = createExtensionHostSessions({ create });

    const session = await sessions.start("worker");

    expect(create).toHaveBeenCalledWith("worker");
    expect(sessions.list()).toEqual([session]);
  });

  it("stays off when the flag is absent or the status read fails", async () => {
    const create = vi.fn(() => fakeSession("worker"));
    const sessions = createExtensionHostSessions({ create });

    fetchStatus.mockResolvedValue(status());
    expect(await loadExtensionHostFlag()).toBe(false);
    expect(await sessions.start("worker")).toBeNull();

    __resetExtensionHostForTests();
    fetchStatus.mockRejectedValue(new Error("no server"));
    expect(await loadExtensionHostFlag()).toBe(false);
    expect(await sessions.start("worker")).toBeNull();
    expect(create).not.toHaveBeenCalled();
  });

  it("reports the extensions directory the status read carried", async () => {
    expect(extensionHostExtensionsRoot()).toBeUndefined();

    fetchStatus.mockResolvedValue({
      ...status(true),
      extensionsDir: "/srv/extensions",
    });
    await loadExtensionHostFlag();

    expect(extensionHostExtensionsRoot()).toBe("/srv/extensions");
  });

  it("leaves the language session untouched while it is off", async () => {
    const harness = languageHarness();
    const { handle, socket } = await openLanguageSession(harness);
    const before = {
      snapshot: handle.getSnapshot(),
      sessions: harness.manager.getSessions(),
      sent: [...socket.sent],
      closes: socket.closeCalls.length,
    };

    fetchStatus.mockResolvedValue(status(false));
    await loadExtensionHostFlag();
    const create = vi.fn(() => fakeSession("worker"));
    const sessions = createExtensionHostSessions({ create });
    expect(await sessions.start("worker")).toBeNull();

    expect(create).not.toHaveBeenCalled();
    expect(handle.getSnapshot()).toEqual(before.snapshot);
    expect(harness.manager.getSessions()).toEqual(before.sessions);
    expect(socket.sent).toEqual(before.sent);
    expect(socket.closeCalls).toHaveLength(before.closes);
  });
});
