// An extension's `show()` opens the output panel even while the panel is not
// mounted: the reveal lives in the session, and a mounted panel is the only
// thing that would otherwise act on it. Only a reveal that arrives after the
// observer mounts counts — the one a session already holds is stale.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../../../dock/controller/SurfaceZonesController";
import { EDITOR_SURFACE_ID } from "../../../dock/surface/surfaceInstances";
import {
  FakeClient,
  flush,
  MockSocket,
} from "../../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../../lsp/sessionManager";
import { __resetExtOutputForTests } from "../../../models/ExtOutputModel";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../../models/LspCatalogModel";
import { __resetLspEnablementForTests } from "../../../settings/lspEnablement";
import type { LspServer } from "../../../utils/lspApi";
import { useExtOutputReveal } from "../useExtOutputReveal";

const harness = vi.hoisted(() => ({
  manager: null as unknown as LspSessionManager,
  activateSidebarPanel: vi.fn(),
}));

vi.mock("../../../lsp/lspSessionManager", () => ({
  get lspSessionManager() {
    return harness.manager;
  },
}));

vi.mock("../../../dock/sidebarActions", () => ({
  activateSidebarPanel: harness.activateSidebarPanel,
}));

const RUST = "rust-analyzer";
const ROOT = "/srv/workspace/repo";
const MAIN = "repo/src/main.rs";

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

function Probe(): null {
  useExtOutputReveal();
  return null;
}

beforeEach(() => {
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
  __resetExtOutputForTests();
  __installLspCatalogForTests([RUST_SERVER]);
  harness.activateSidebarPanel.mockClear();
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
  });
});

afterEach(() => {
  cleanup();
  __resetExtOutputForTests();
  harness.manager.dispose();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
});

async function ready(): Promise<FakeClient> {
  await act(async () => {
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
  });
  return clients[clients.length - 1];
}

function emit(client: FakeClient, method: string, params: unknown): void {
  act(() => {
    client.emitServerMessage(method, params);
  });
}

describe("useExtOutputReveal", () => {
  it("opens the output panel for a reveal no panel is mounted to take", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const client = await ready();
    emit(client, "ttyx/outputChannel/register", {
      id: "one",
      name: "rust-analyzer Language Server",
    });

    render(<Probe />);
    expect(harness.activateSidebarPanel).not.toHaveBeenCalled();

    emit(client, "ttyx/outputChannel/reveal", {
      id: "one",
      preserveFocus: true,
    });

    expect(harness.activateSidebarPanel).toHaveBeenCalledWith(
      "right",
      "output",
    );
  });

  it("leaves the layout alone for a reveal the session already held", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const client = await ready();
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/reveal", {
      id: "one",
      preserveFocus: false,
    });

    render(<Probe />);
    emit(client, "ttyx/outputChannel/append", { id: "one", text: "hello\n" });

    expect(harness.activateSidebarPanel).not.toHaveBeenCalled();
  });
});
