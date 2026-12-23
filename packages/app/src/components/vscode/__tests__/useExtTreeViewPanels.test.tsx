// One surface per extension view: registered in the bottom zone as the
// followed session's extensions contribute views, updated when a view is
// retitled, and dropped — with its zone seat — when the view goes away.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  activateSurface,
  activeSurfaceOfZone,
  getSurfaceZonesState,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../../../dock/controller/SurfaceZonesController";
import {
  getPanelById,
  panelDefaultZone,
  resetSidebarRegistry,
} from "../../../dock/surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../../../dock/surface/surfaceInstances";
import {
  FakeClient,
  flush,
  MockSocket,
} from "../../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../../lsp/sessionManager";
import { __resetExtTreeViewsForTests } from "../../../models/ExtTreeViewModel";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../../models/LspCatalogModel";
import { __resetLspEnablementForTests } from "../../../settings/lspEnablement";
import type { LspServer } from "../../../utils/lspApi";
import { useExtTreeViewPanels } from "../useExtTreeViewPanels";

const harness = vi.hoisted(() => ({
  manager: null as unknown as LspSessionManager,
}));

vi.mock("../../../lsp/lspSessionManager", () => ({
  get lspSessionManager() {
    return harness.manager;
  },
}));

const RUST = "rust-analyzer";
const ROOT = "/srv/workspace/repo";
const MAIN = "repo/src/main.rs";
const VIEW = "ext.items";
const PANEL_ID = `ext-view:${VIEW}`;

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
  useExtTreeViewPanels();
  return null;
}

beforeEach(() => {
  resetSidebarRegistry();
  resetSurfaceZonesStoreForTests();
  localStorage.clear();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
  __resetExtTreeViewsForTests();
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
  });
});

afterEach(() => {
  cleanup();
  __resetExtTreeViewsForTests();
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

describe("useExtTreeViewPanels", () => {
  it("registers a bottom-zone surface per view and drops it with the view", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const client = await ready();

    render(<Probe />);
    expect(getPanelById(PANEL_ID)).toBeUndefined();

    emit(client, "ttyx/treeView/register", {
      viewId: VIEW,
      title: "Items",
      description: null,
      showCollapseAll: true,
      canSelectMany: false,
    });

    const panel = await waitFor(() => {
      const registered = getPanelById(PANEL_ID);
      expect(registered).toBeDefined();
      return registered!;
    });
    expect(panel.label).toBe("Items");
    expect(panelDefaultZone(panel)).toBe("bottom");
    expect(panel.hiddenFromRail).toBe(true);

    // A retitled view re-labels its surface without replacing the content
    // component, so what the user expanded survives.
    const content = panel.content;
    emit(client, "ttyx/treeView/setTitle", { viewId: VIEW, title: "Renamed" });
    await waitFor(() => expect(getPanelById(PANEL_ID)?.label).toBe("Renamed"));
    expect(getPanelById(PANEL_ID)?.content).toBe(content);

    // The view's zone seat goes with it.
    activateSurface(PANEL_ID);
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "bottom")).toBe(
      PANEL_ID,
    );

    emit(client, "ttyx/treeView/dispose", { viewId: VIEW });
    await waitFor(() => expect(getPanelById(PANEL_ID)).toBeUndefined());
    expect(activeSurfaceOfZone(getSurfaceZonesState(), "bottom")).toBeNull();
  });
});
