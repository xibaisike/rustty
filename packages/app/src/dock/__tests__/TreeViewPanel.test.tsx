// The extension views panel: the views the followed session's extensions
// registered, their items pulled from the extension host, and every user
// action reported back. These tests drive the real model over mock sockets.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ProductIconProvider } from "@ttyx/ui-kit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeClient, flush, MockSocket } from "../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../lsp/sessionManager";
import { __resetExtTreeViewsForTests } from "../../models/ExtTreeViewModel";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../models/LspCatalogModel";
import { __resetLspEnablementForTests } from "../../settings/lspEnablement";
import type { LspServer } from "../../utils/lspApi";
import { TreeViewPanel } from "../adapters/TreeViewPanel";
import {
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import { resetSidebarRegistry } from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";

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
const VIEW = "ext.items";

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

const GROUP = {
  handle: "group",
  parentHandle: null,
  label: "Group",
  description: "1 item",
  tooltip: null,
  command: null,
  contextValue: "group",
  themeIcon: { id: "folder", color: null },
  collapsibleState: 1,
  checkbox: null,
  accessibilityLabel: null,
};

const LEAF = {
  handle: "group/leaf",
  parentHandle: "group",
  label: "Leaf",
  description: null,
  tooltip: null,
  command: { id: "ext.run", title: "Run", arguments: ["group/leaf"] },
  contextValue: "entry",
  themeIcon: null,
  collapsibleState: 0,
  checkbox: { checked: false, tooltip: "done" },
  accessibilityLabel: null,
};

let sockets: MockSocket[] = [];
let clients: FakeClient[] = [];
let user: ReturnType<typeof userEvent.setup>;
let answered: Set<unknown>;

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
  answered = new Set();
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
  user = userEvent.setup();
});

afterEach(() => {
  cleanup();
  __resetExtTreeViewsForTests();
  harness.manager.dispose();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
});

async function ready(): Promise<{ socket: MockSocket; client: FakeClient }> {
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
  return {
    socket: sockets[sockets.length - 1],
    client: clients[clients.length - 1],
  };
}

function emit(client: FakeClient, method: string, params: unknown): void {
  act(() => {
    client.emitServerMessage(method, params);
  });
}

function sentFrames(socket: MockSocket): Array<Record<string, unknown>> {
  return socket.sent.map((raw) => JSON.parse(raw) as Record<string, unknown>);
}

function framesFor(socket: MockSocket, method: string) {
  return sentFrames(socket).filter((frame) => frame.method === method);
}

/** Answers the oldest pull the panel is still waiting on. */
async function answer(
  socket: MockSocket,
  items: unknown[],
  errors: unknown[] = [],
): Promise<Record<string, unknown>> {
  const frame = await waitFor(() => {
    const pending = sentFrames(socket).find(
      (candidate) =>
        candidate.method === "ttyx/treeView/getChildren" &&
        !answered.has(candidate.id),
    );
    expect(pending, "a pull the panel is waiting on").toBeTruthy();
    return pending as Record<string, unknown>;
  });
  answered.add(frame.id);
  await act(async () => {
    socket.frame({
      jsonrpc: "2.0",
      id: frame.id,
      result: { items, errors },
    });
    await flush();
  });
  return frame;
}

const registerView = (client: FakeClient): void =>
  emit(client, "ttyx/treeView/register", {
    viewId: VIEW,
    title: "Items",
    description: null,
    showCollapseAll: true,
    canSelectMany: false,
  });

const item = (handle: string) =>
  document.querySelector(`[data-tree-item='${handle}']`) as HTMLElement | null;

describe("TreeViewPanel", () => {
  it("shows the empty state until an extension registers a view", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    await ready();
    render(<TreeViewPanel viewId={VIEW} />);

    expect(screen.getByText("No extension views")).toBeTruthy();
  });

  it("pulls a view's roots and reports that the view is on screen", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<TreeViewPanel viewId={VIEW} />);
    registerView(client);
    const pull = await answer(socket, [GROUP]);

    expect(pull).toMatchObject({ params: { viewId: VIEW } });
    expect(item("group")?.textContent).toContain("Group");
    expect(item("group")?.getAttribute("aria-expanded")).toBe("false");
    expect(framesFor(socket, "ttyx/treeView/setVisible")).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setVisible",
        params: { viewId: VIEW, visible: true },
      },
    ]);
  });

  it("renders a product icon theme glyph for an otherwise unmapped item codicon", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(
      <ProductIconProvider
        resolver={(_name, codicon) =>
          codicon === "symbol-constructor"
            ? { character: "\ue003", fontFamily: "carbon" }
            : null
        }
      >
        <TreeViewPanel viewId={VIEW} />
      </ProductIconProvider>,
    );
    registerView(client);
    await answer(socket, [
      { ...GROUP, themeIcon: { id: "symbol-constructor", color: null } },
    ]);

    const text = item("group")?.querySelector("svg text");
    expect(text?.textContent).toBe("\ue003");
    expect(text?.getAttribute("font-family")).toBe("carbon");
  });

  it("pulls an item's children when it is expanded, and says so", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<TreeViewPanel viewId={VIEW} />);
    registerView(client);
    await answer(socket, [GROUP]);

    await user.click(screen.getByRole("button", { name: "Expand" }));
    const pull = await answer(socket, [LEAF]);

    expect(pull).toMatchObject({
      params: { viewId: VIEW, handles: ["group"] },
    });
    expect(item("group")?.getAttribute("aria-expanded")).toBe("true");
    expect(item("group/leaf")?.getAttribute("aria-level")).toBe("2");
    expect(framesFor(socket, "ttyx/treeView/setExpanded")).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setExpanded",
        params: { viewId: VIEW, handle: "group", expanded: true },
      },
    ]);
  });

  it("reports the item the user selects and runs its command", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<TreeViewPanel viewId={VIEW} />);
    registerView(client);
    await answer(socket, [
      { ...GROUP, collapsibleState: 0, command: LEAF.command },
    ]);

    await user.click(item("group") as HTMLElement);

    expect(framesFor(socket, "ttyx/treeView/setSelection")).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setSelection",
        params: {
          viewId: VIEW,
          selectedHandles: ["group"],
          focusedHandle: "group",
        },
      },
    ]);
    expect(framesFor(socket, "ttyx/treeView/activate")).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/activate",
        params: { command: LEAF.command },
      },
    ]);
  });

  it("reports a checkbox the user changes", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<TreeViewPanel viewId={VIEW} />);
    registerView(client);
    await answer(socket, [
      { ...GROUP, collapsibleState: 0, checkbox: LEAF.checkbox },
    ]);

    await user.click(screen.getByRole("checkbox"));

    expect(framesFor(socket, "ttyx/treeView/setCheckboxState")).toEqual([
      {
        jsonrpc: "2.0",
        method: "ttyx/treeView/setCheckboxState",
        params: {
          viewId: VIEW,
          updates: [{ handle: "group", checked: true }],
        },
      },
    ]);
  });

  it("re-pulls what it shows when the extension refreshes the view", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<TreeViewPanel viewId={VIEW} />);
    registerView(client);
    await answer(socket, [GROUP]);
    expect(item("group")).toBeTruthy();

    emit(client, "ttyx/treeView/refresh", { viewId: VIEW });
    await answer(socket, [{ ...GROUP, handle: "other", label: "Other" }]);

    expect(item("group")).toBeNull();
    expect(item("other")?.textContent).toContain("Other");
  });

  it("shows what the extension publishes beside the items", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<TreeViewPanel viewId={VIEW} />);
    registerView(client);
    await answer(socket, [GROUP]);

    emit(client, "ttyx/treeView/setMessage", {
      viewId: VIEW,
      message: "working",
    });
    emit(client, "ttyx/treeView/setBadge", {
      viewId: VIEW,
      badge: { value: 2, tooltip: "two" },
    });

    expect(screen.getByText("working")).toBeTruthy();
    expect(screen.getByText("2")).toBeTruthy();
  });
});
