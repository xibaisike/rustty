// The output panel adapter: the channels the followed session's extensions
// registered, the one the reader shows, and the clear the relay answers. The
// kit owns the strip; these tests drive the real model over mock sockets.
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeClient, flush, MockSocket } from "../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../lsp/sessionManager";
import { __resetExtOutputForTests } from "../../models/ExtOutputModel";
import {
  __installLspCatalogForTests,
  __resetLspCatalogForTests,
} from "../../models/LspCatalogModel";
import { __resetLspEnablementForTests } from "../../settings/lspEnablement";
import type { LspServer } from "../../utils/lspApi";
import { OutputPanel } from "../adapters/OutputPanel";
import {
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import { requestOutputChannel } from "../outputChannelActions";
import { resetSidebarRegistry } from "../surface/SidebarRegistry";
import { EDITOR_SURFACE_ID } from "../surface/surfaceInstances";

const harness = vi.hoisted(() => ({
  manager: null as unknown as LspSessionManager,
  activateSidebarPanel: vi.fn(),
}));

vi.mock("../../lsp/lspSessionManager", () => ({
  get lspSessionManager() {
    return harness.manager;
  },
}));

vi.mock("../sidebarActions", () => ({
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
let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  resetSidebarRegistry();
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
  user = userEvent.setup();
});

afterEach(() => {
  cleanup();
  __resetExtOutputForTests();
  harness.manager.dispose();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
});

/** Attaches the followed document and drives its session through a start. */
async function ready(
  path = MAIN,
): Promise<{ socket: MockSocket; client: FakeClient }> {
  await act(async () => {
    harness.manager.acquire({
      presetId: RUST,
      path,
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

const selector = () =>
  screen.queryByRole("combobox", { name: "Output channels" });
const content = () =>
  document.querySelector("[data-output-content]")?.textContent ?? null;
const options = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.click(selector() as HTMLElement);
  return within(await screen.findByRole("listbox")).getAllByRole("option");
};
const pick = async (user: ReturnType<typeof userEvent.setup>, name: string) => {
  await user.click(selector() as HTMLElement);
  await user.click(await screen.findByRole("option", { name }));
};

describe("OutputPanel", () => {
  it("shows the empty state until an extension registers a channel", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    await ready();
    render(<OutputPanel />);

    expect(screen.getByText("No output channels")).toBeTruthy();
    expect(selector()).toBeNull();
  });

  it("lists the session's channels and shows the first one's content", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { client } = await ready();
    const user = userEvent.setup();

    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/register", { id: "two", name: "Second" });
    emit(client, "ttyx/outputChannel/append", { id: "one", text: "hello\n" });
    emit(client, "ttyx/outputChannel/append", { id: "two", text: "other\n" });

    expect(selector()?.textContent).toBe("First");
    expect((await options(user)).map((option) => option.textContent)).toEqual([
      "First",
      "Second",
    ]);
    expect(content()).toBe("hello\n");
  });

  it("shows the channel the reader selects", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { client } = await ready();
    const user = userEvent.setup();

    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/register", { id: "two", name: "Second" });
    emit(client, "ttyx/outputChannel/append", { id: "two", text: "other\n" });

    await pick(user, "Second");

    expect(selector()?.textContent).toBe("Second");
    expect(content()).toBe("other\n");
  });

  it("shows the channel an extension reveals and brings the panel forward", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { client } = await ready();

    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/register", { id: "two", name: "Second" });
    emit(client, "ttyx/outputChannel/append", { id: "two", text: "other\n" });

    emit(client, "ttyx/outputChannel/reveal", {
      id: "two",
      preserveFocus: true,
    });

    await waitFor(() => {
      expect(selector()?.textContent).toBe("Second");
    });
    expect(content()).toBe("other\n");
    expect(harness.activateSidebarPanel).toHaveBeenCalledWith(
      "right",
      "output",
    );
  });

  it("shows the channel the app asks for by name", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { client } = await ready();

    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/register", { id: "two", name: "Second" });
    emit(client, "ttyx/outputChannel/append", { id: "two", text: "other\n" });

    act(() => requestOutputChannel("Second"));

    await waitFor(() => {
      expect(selector()?.textContent).toBe("Second");
    });
    expect(content()).toBe("other\n");
  });

  it("takes a request made before the panel it opens exists", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { client } = await ready();

    requestOutputChannel("Second");
    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/register", { id: "two", name: "Second" });
    emit(client, "ttyx/outputChannel/append", { id: "two", text: "other\n" });

    await waitFor(() => {
      expect(selector()?.textContent).toBe("Second");
    });
    expect(content()).toBe("other\n");
  });

  it("moves off a channel an extension hides", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { client } = await ready();
    const user = userEvent.setup();

    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/register", { id: "two", name: "Second" });
    await pick(user, "Second");
    expect(selector()?.textContent).toBe("Second");

    emit(client, "ttyx/outputChannel/close", { id: "two" });

    await waitFor(() => {
      expect(selector()?.textContent).toBe("First");
    });
  });

  it("asks the relay to clear the channel and shows what it answers", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    const { socket, client } = await ready();

    render(<OutputPanel />);
    emit(client, "ttyx/outputChannel/register", { id: "one", name: "First" });
    emit(client, "ttyx/outputChannel/append", { id: "one", text: "hello\n" });
    expect(content()).toBe("hello\n");

    await user.click(
      document.querySelector("[data-output-action='clear']") as HTMLElement,
    );
    expect(sentFrames(socket).at(-1)).toEqual({
      jsonrpc: "2.0",
      method: "ttyx/outputChannel/clear",
      params: { id: "one" },
    });

    emit(client, "ttyx/outputChannel/set", { id: "one", content: "" });
    await waitFor(() => {
      expect(content()).toBeNull();
    });
    expect(screen.getByText("Nothing written yet")).toBeTruthy();
  });
});
