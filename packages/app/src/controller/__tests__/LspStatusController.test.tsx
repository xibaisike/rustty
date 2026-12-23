import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../../dock/controller/SurfaceZonesController";
import { EDITOR_SURFACE_ID } from "../../dock/surface/surfaceInstances";
import { FakeClient, flush, MockSocket } from "../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../lsp/sessionManager";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../models/LspCatalogModel";
import { __resetLspStatusForTests } from "../../models/LspStatusModel";
import {
  __resetLspEnablementForTests,
  isLspEnabled,
  setLspEnabled,
} from "../../settings/lspEnablement";
import type { LspServer } from "../../utils/lspApi";
import { useLspStatus } from "../LspStatusController";

const harness = vi.hoisted(() => ({
  manager: null as unknown as LspSessionManager,
}));

vi.mock("../../lsp/lspSessionManager", () => ({
  get lspSessionManager() {
    return harness.manager;
  },
}));

const RUST = "rust-analyzer";
const ROOT = "/srv/workspace/repo";
const MAIN = "repo/src/main.rs";

const RUST_SERVER: LspServer = {
  id: RUST,
  name: "rust-analyzer",
  languages: { rs: "rust" },
  initializationOptions: null,
  install: null,
  detected: "/usr/local/bin/rust-analyzer",
};

let sockets: MockSocket[] = [];
let clients: FakeClient[] = [];

beforeEach(() => {
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
  __installLspCatalogForTests([RUST_SERVER]);
  sockets = [];
  clients = [];
  harness.manager = new LspSessionManager({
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
  openSurface(EDITOR_SURFACE_ID, MAIN);
});

afterEach(() => {
  cleanup();
  __resetLspStatusForTests();
  harness.manager.dispose();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
});

/** Attaches a session for the followed file and drives it to ready. */
async function ready() {
  harness.manager.acquire({
    presetId: RUST,
    path: MAIN,
    lspLanguageId: "rust",
    initializationOptions: null,
  });
  sockets[sockets.length - 1].ready(ROOT, "/srv/workspace");
  await flush();
  clients[clients.length - 1].resolveReady();
  await flush();
}

describe("useLspStatus", () => {
  it("exposes the derived state with identity-stable actions", async () => {
    const { result } = renderHook(() => useLspStatus());
    expect(result.current.state).toBe("connecting");
    const actions = {
      restart: result.current.restart,
      stop: result.current.stop,
      start: result.current.start,
      enable: result.current.enable,
    };

    await act(async () => {
      await ready();
    });
    expect(result.current.state).toBe("ready");
    expect(result.current.root).toBe(ROOT);
    expect(result.current.restart).toBe(actions.restart);
    expect(result.current.stop).toBe(actions.stop);
    expect(result.current.start).toBe(actions.start);
    expect(result.current.enable).toBe(actions.enable);
  });

  it("restart, stop, and start act on the session the item names", async () => {
    const { result } = renderHook(() => useLspStatus());
    await act(async () => {
      await ready();
    });

    act(() => result.current.restart());
    expect(sockets).toHaveLength(2);
    expect(result.current.state).toBe("connecting");

    await act(async () => {
      sockets[1].ready(ROOT, "/srv/workspace");
      await flush();
      clients[1].resolveReady();
      await flush();
    });
    act(() => result.current.stop());
    expect(result.current.state).toBe("stopped");

    act(() => result.current.start());
    expect(sockets).toHaveLength(3);
    expect(result.current.state).toBe("connecting");
  });

  it("enable switches the disabled entry back on", () => {
    setLspEnabled(RUST, false);
    const { result } = renderHook(() => useLspStatus());
    expect(result.current.state).toBe("disabled");

    act(() => result.current.enable());
    expect(isLspEnabled(RUST)).toBe(true);
    expect(result.current.state).toBe("connecting");
  });

  it("does nothing without a session identity", () => {
    const { result } = renderHook(() => useLspStatus());
    expect(result.current.state).toBe("connecting");
    expect(result.current.root).toBeNull();

    act(() => {
      result.current.restart();
      result.current.stop();
      result.current.start();
    });
    expect(sockets).toHaveLength(0);
    expect(result.current.state).toBe("connecting");
  });
});