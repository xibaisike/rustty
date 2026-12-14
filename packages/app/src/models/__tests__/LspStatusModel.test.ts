import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  activateInstance,
  activateSurface,
  closeInstance,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../../dock/controller/SurfaceZonesController";
import {
  registerSidebarPanel,
  resetSidebarRegistry,
} from "../../dock/surface/SidebarRegistry";
import {
  EDITOR_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../../dock/surface/surfaceInstances";
import { FakeClient, flush, MockSocket } from "../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../lsp/sessionManager";
import {
  __resetLspEnablementForTests,
  setLspEnabled,
} from "../../settings/lspEnablement";
import type { LspServer } from "../../utils/lspApi";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../LspCatalogModel";
import { LspStatusModel } from "../LspStatusModel";

// The model reads the app's session singleton; each test installs a real
// manager over mock sockets behind that binding.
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
const LIB = "repo/src/lib.rs";

const RUST_SERVER: LspServer = {
  id: RUST,
  name: "rust-analyzer",
  languages: { rs: "rust" },
  initializationOptions: null,
  install: {
    command: "cargo install rust-analyzer",
    docsUrl: "https://ra.dev",
  },
  detected: "/usr/local/bin/rust-analyzer",
};

let sockets: MockSocket[] = [];
let clients: FakeClient[] = [];
const models: LspStatusModel[] = [];

beforeEach(() => {
  resetSidebarRegistry();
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
});

afterEach(() => {
  for (const model of models.splice(0)) model.dispose();
  harness.manager.dispose();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
});

/** A model with one observer, so its sources are subscribed. */
function observe() {
  const model = new LspStatusModel();
  models.push(model);
  const changed = vi.fn();
  model.subscribe(changed);
  return { model, changed };
}

/** Drives the newest session through `ready` and a successful initialize. */
async function ready(path = MAIN) {
  const handle = harness.manager.acquire({
    presetId: RUST,
    path,
    lspLanguageId: "rust",
    initializationOptions: null,
  });
  const socket = sockets[sockets.length - 1];
  socket.ready(ROOT, "/srv/workspace");
  await flush();
  const client = clients[clients.length - 1];
  client.resolveReady();
  await flush();
  return { handle, socket, client };
}

describe("LspStatusModel followed editor", () => {
  it("no editor tab yields the empty state", () => {
    const { model } = observe();
    expect(model.getSnapshot()).toMatchObject({
      state: "none",
      path: null,
      presetId: null,
      serverName: null,
    });
  });

  it("an unclaimed file yields the empty state", () => {
    openSurface(EDITOR_SURFACE_ID, "notes.txt");
    const { model } = observe();
    expect(model.getSnapshot().state).toBe("none");
    expect(model.getSnapshot().path).toBe("notes.txt");
  });

  it("follows the most recently activated editor tab across hosts", () => {
    openSurface(EDITOR_SURFACE_ID, MAIN, { home: "right" });
    openSurface(EDITOR_SURFACE_ID, LIB, { home: "bottom" });
    activateInstance(EDITOR_SURFACE_ID, MAIN);
    const { model } = observe();
    expect(model.getSnapshot().path).toBe(MAIN);

    activateInstance(EDITOR_SURFACE_ID, LIB);
    expect(model.getSnapshot().path).toBe(LIB);
  });

  it("a later terminal tab does not change the item", () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { model } = observe();
    const before = model.getSnapshot();

    openSurface(TERMINAL_SURFACE_ID, "s1");
    activateInstance(TERMINAL_SURFACE_ID, "s1");
    expect(model.getSnapshot()).toBe(before);
    expect(model.getSnapshot().path).toBe(MAIN);
  });

  it("a tab behind a panel still counts", () => {
    registerSidebarPanel({
      id: "files",
      icon: null,
      label: "files",
      content: () => null,
      position: "right",
    });
    openSurface(EDITOR_SURFACE_ID, MAIN, { home: "right" });
    activateSurface("files");
    const { model } = observe();
    expect(model.getSnapshot().path).toBe(MAIN);
    expect(model.getSnapshot().state).not.toBe("none");
  });

  it("closing the followed tab falls back, then empties", () => {
    openSurface(EDITOR_SURFACE_ID, LIB);
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { model } = observe();
    expect(model.getSnapshot().path).toBe(MAIN);

    closeInstance(EDITOR_SURFACE_ID, MAIN);
    expect(model.getSnapshot().path).toBe(LIB);

    closeInstance(EDITOR_SURFACE_ID, LIB);
    expect(model.getSnapshot().state).toBe("none");
  });
});

describe("LspStatusModel state mapping", () => {
  beforeEach(() => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
  });

  it("a missing command reports not installed with the entry's hint", () => {
    __installLspCatalogForTests([{ ...RUST_SERVER, detected: null }]);
    const { model } = observe();
    expect(model.getSnapshot()).toMatchObject({
      state: "not-installed",
      presetId: RUST,
      serverName: "rust-analyzer",
      install: RUST_SERVER.install,
      root: null,
    });
  });

  it("a disabled entry reports disabled and names the preset to enable", () => {
    setLspEnabled(RUST, false);
    const { model } = observe();
    expect(model.getSnapshot()).toMatchObject({
      state: "disabled",
      presetId: RUST,
      serverName: "rust-analyzer",
      install: null,
    });

    setLspEnabled(RUST, true);
    expect(model.getSnapshot().state).toBe("connecting");
  });

  it("the first claimant that can serve wins over a disabled one", () => {
    __installLspCatalogForTests([
      { ...RUST_SERVER, id: "vscode", name: "VS Code extensions" },
      RUST_SERVER,
    ]);
    setLspEnabled("vscode", false);
    const { model } = observe();
    expect(model.getSnapshot()).toMatchObject({
      state: "connecting",
      presetId: RUST,
      serverName: "rust-analyzer",
    });
  });

  it("a session on its way up reports connecting", async () => {
    const { model } = observe();
    expect(model.getSnapshot().state).toBe("connecting");

    harness.manager.acquire({
      presetId: RUST,
      path: MAIN,
      lspLanguageId: "rust",
      initializationOptions: null,
    });
    expect(model.getSnapshot()).toMatchObject({
      state: "connecting",
      root: null,
    });

    sockets[0].ready(ROOT, "/srv/workspace");
    await flush();
    expect(model.getSnapshot()).toMatchObject({
      state: "connecting",
      root: ROOT,
    });
  });

  it("a synchronized session reports ready with its root and log", async () => {
    const { model, changed } = observe();
    const { socket } = await ready();
    expect(model.getSnapshot()).toMatchObject({
      state: "ready",
      presetId: RUST,
      root: ROOT,
      failure: null,
    });

    socket.log("warning: unused variable\n");
    expect(model.getSnapshot().log).toEqual([
      {
        source: "stderr",
        text: "warning: unused variable\n",
        at: expect.any(Number),
      },
    ]);
    expect(changed).toHaveBeenCalled();
  });

  it("an exited session reports dead and keeps its log", async () => {
    const { model } = observe();
    const { socket } = await ready();
    socket.log("panicked at 'boom'\n");
    socket.exit(1, null, "panicked at 'boom'");
    await flush();

    expect(model.getSnapshot()).toMatchObject({ state: "dead", root: ROOT });
    expect(model.getSnapshot().log).toHaveLength(1);
  });

  it("a stopped session reports stopped, even with no editor attached", async () => {
    const { model } = observe();
    const { handle } = await ready();
    expect(model.getSnapshot().state).toBe("ready");

    // The stop lands first; the attach path then releases its handle.
    harness.manager.stop(RUST, ROOT);
    handle.release();
    expect(model.getSnapshot()).toMatchObject({
      state: "stopped",
      presetId: RUST,
      root: ROOT,
    });

    harness.manager.start(RUST, ROOT);
    // With no editor left the stop is only lifted; the attach path re-acquires.
    harness.manager.acquire({
      presetId: RUST,
      path: MAIN,
      lspLanguageId: "rust",
      initializationOptions: null,
    });
    expect(model.getSnapshot().state).toBe("connecting");
  });

  it("start respawns a session whose editors still hold their handles", async () => {
    const { model } = observe();
    await ready();
    harness.manager.stop(RUST, ROOT);
    expect(model.getSnapshot().state).toBe("stopped");

    harness.manager.start(RUST, ROOT);
    expect(model.getSnapshot()).toMatchObject({
      state: "connecting",
      root: null,
    });
    expect(sockets).toHaveLength(2);
  });

  it("a failed replacement reports the failure on the dead session", async () => {
    const { model } = observe();
    const { handle, socket } = await ready();
    socket.exit(1, null, "");
    await flush();

    harness.manager.restart(RUST, ROOT);
    sockets[1].errorFrame("spawn_failed", "command not found");
    await flush();
    expect(model.getSnapshot()).toMatchObject({
      state: "dead",
      failure: "command not found",
    });
    expect(handle.getSnapshot().status).toBe("dead");
  });

  it("publishes only when the derived state changes", async () => {
    const { model, changed } = observe();
    await ready();
    changed.mockClear();
    const before = model.getSnapshot();

    // A terminal activation and a repeated log-free publish change nothing.
    openSurface(TERMINAL_SURFACE_ID, "s1");
    expect(model.getSnapshot()).toBe(before);
    expect(changed).not.toHaveBeenCalled();
  });
});
