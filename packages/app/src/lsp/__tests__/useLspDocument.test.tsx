import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../models/LspCatalogModel";
import { __resetLspEnablementForTests } from "../../settings/lspEnablement";
import type { LspServer } from "../../utils/lspApi";
import { LspSessionManager } from "../sessionManager";
import { useLspDocument } from "../useLspDocument";
import { FakeClient, flush, MockSocket } from "./testSupport";

// The hook reads the app's singleton, so each test installs a real manager
// over mock sockets behind that binding.
const harness = vi.hoisted(() => ({
  manager: null as unknown as LspSessionManager,
}));

vi.mock("../lspSessionManager", () => ({
  get lspSessionManager() {
    return harness.manager;
  },
}));

const RUST_SERVER: LspServer = {
  id: "rust-analyzer",
  name: "rust-analyzer",
  languages: { rs: "rust" },
  initializationOptions: null,
  install: null,
  detected: "/usr/local/bin/rust-analyzer",
};

const ROOT = "/srv/workspace/repo";

function setup() {
  const sockets: MockSocket[] = [];
  const clients: FakeClient[] = [];
  const connects: Array<{ presetId: string; path: string }> = [];
  harness.manager = new LspSessionManager({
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
    toastError: vi.fn(),
    clientInfo: { name: "ttyx-test" },
  });
  return { sockets, clients, connects };
}

/** Drives the newest socket through `ready` and a successful initialize. */
async function resolveNewest(session: ReturnType<typeof setup>): Promise<void> {
  await act(async () => {
    session.sockets[session.sockets.length - 1].ready(ROOT, "/srv/workspace");
    await flush();
    session.clients[session.clients.length - 1].resolveReady();
    await flush();
  });
}

describe("useLspDocument stopped state", () => {
  beforeEach(() => {
    __resetLspCatalogForTests();
    __resetLspEnablementForTests();
    __installLspCatalogForTests([RUST_SERVER]);
  });

  afterEach(() => {
    cleanup();
    harness.manager.dispose();
    __resetLspCatalogForTests();
    __resetLspEnablementForTests();
  });

  it("attaches a fresh mount and binds the document", async () => {
    const session = setup();
    const { result } = renderHook(() => useLspDocument("repo/src/main.rs"));

    expect(session.connects).toEqual([
      { presetId: "rust-analyzer", path: "repo/src/main.rs" },
    ]);
    expect(result.current.handle).not.toBeNull();
    expect(result.current.binding).toBeNull();

    await resolveNewest(session);
    expect(result.current.binding).toBe(session.clients[0].documents[0]);
  });

  it("a stopped session detaches its editor and refuses a later open of that root", async () => {
    const session = setup();
    const first = renderHook(() => useLspDocument("repo/src/main.rs"));
    await resolveNewest(session);

    act(() => {
      expect(harness.manager.stop("rust-analyzer", ROOT)).toBe(true);
    });
    expect(first.result.current.handle).toBeNull();
    expect(first.result.current.binding).toBeNull();
    expect(session.sockets[0].closed).toBe(true);

    // A newly opened file under the stopped root starts no session at all.
    const second = renderHook(() => useLspDocument("repo/src/lib.rs"));
    expect(session.connects).toHaveLength(1);
    expect(second.result.current.handle).toBeNull();
    expect(second.result.current.binding).toBeNull();
  });

  it("start reattaches the editors still open", async () => {
    const session = setup();
    const editor = renderHook(() => useLspDocument("repo/src/main.rs"));
    await resolveNewest(session);
    act(() => {
      harness.manager.stop("rust-analyzer", ROOT);
    });

    act(() => {
      expect(harness.manager.start("rust-analyzer", ROOT)).toBe(true);
    });
    expect(session.connects).toHaveLength(2);
    expect(editor.result.current.handle).not.toBeNull();

    await resolveNewest(session);
    expect(editor.result.current.binding).toBe(session.clients[1].documents[0]);
  });

  it("a fresh mount attaches normally once the stop is lifted", async () => {
    const session = setup();
    const editor = renderHook(() => useLspDocument("repo/src/main.rs"));
    await resolveNewest(session);
    act(() => {
      harness.manager.stop("rust-analyzer", ROOT);
    });
    editor.unmount();

    act(() => {
      harness.manager.start("rust-analyzer", ROOT);
    });
    expect(session.connects).toHaveLength(1);

    const reopened = renderHook(() => useLspDocument("repo/src/main.rs"));
    expect(session.connects).toHaveLength(2);
    await resolveNewest(session);
    expect(reopened.result.current.binding).toBe(
      session.clients[1].documents[0],
    );
  });

  it("a stop of another root leaves this editor attached", async () => {
    const session = setup();
    const editor = renderHook(() => useLspDocument("repo/src/main.rs"));
    await resolveNewest(session);

    act(() => {
      expect(
        harness.manager.stop("rust-analyzer", "/srv/workspace/other"),
      ).toBe(false);
    });
    expect(editor.result.current.handle).not.toBeNull();
    expect(editor.result.current.binding).toBe(session.clients[0].documents[0]);
  });

  it("log publishes do not re-render an attached editor", async () => {
    const session = setup();
    let renders = 0;
    const { result } = renderHook(() => {
      renders += 1;
      return useLspDocument("repo/src/main.rs");
    });
    await resolveNewest(session);
    const before = renders;

    act(() => {
      session.sockets[0].log("warning: unused variable\n");
      session.sockets[0].log("note: consider removing it\n");
    });
    expect(renders).toBe(before);
    expect(result.current.binding).toBe(session.clients[0].documents[0]);
  });
});
