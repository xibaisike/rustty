// The dock's status bar adapter: the LSP item's label, tone and accessible
// name per state, and the menu's actions — restart, stop, start, enable, the
// install hint and the session log. The kit owns the strip and the anchored
// menu; these tests drive the real status model over mock sockets.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetAppExtensionHostsForTests,
  appExtensionHosts,
} from "../../extensionHost/appHosts";
import { FakeClient, flush, MockSocket } from "../../lsp/__tests__/testSupport";
import { LspSessionManager } from "../../lsp/sessionManager";
import { __resetExtStatusBarForTests } from "../../models/ExtStatusBarModel";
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
import { StatusBar } from "../adapters/StatusBar";
import {
  closeInstance,
  openSurface,
  resetSurfaceZonesStoreForTests,
} from "../controller/SurfaceZonesController";
import { onOutputChannelRequest } from "../outputChannelActions";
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
const FACADE = "vscode";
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

const FACADE_SERVER: LspServer = {
  id: FACADE,
  name: "VS Code extensions",
  languages: { rs: "rust" },
  initializationOptions: null,
  install: null,
  detected: "/srv/extensions/ttyx.language-facade-1.151.0",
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
  __resetLspStatusForTests();
  __resetExtStatusBarForTests();
  __resetAppExtensionHostsForTests();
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
    clientInfo: { name: "ttyx-test" },
  });
  user = userEvent.setup();
});

afterEach(() => {
  cleanup();
  __resetLspStatusForTests();
  __resetExtStatusBarForTests();
  __resetAppExtensionHostsForTests();
  harness.manager.dispose();
  __resetLspCatalogForTests();
  __resetLspEnablementForTests();
});

const bar = () => document.querySelector("[data-status-bar]");
const item = () =>
  document.querySelector("[data-status-bar-item='lsp']") as HTMLElement | null;
/** The item's accessible name: its subject and the state it reports. */
const name = () => item()?.getAttribute("aria-label");
const tone = () => item()?.getAttribute("data-tone");

/** Opens the item's menu and returns its popup. */
async function openMenu(): Promise<HTMLElement> {
  await user.click(item() as HTMLElement);
  return (await screen.findByRole("menu")) as HTMLElement;
}

const menuItems = () =>
  screen.queryAllByRole("menuitem").map((node) => node.textContent);

/** Attaches one document and drives its session through a successful start. */
async function ready(path = MAIN) {
  let handle!: ReturnType<LspSessionManager["acquire"]>;
  await act(async () => {
    handle = harness.manager.acquire({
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
  return handle;
}

describe("StatusBar item per state", () => {
  it("renders nothing without a followed editor tab", () => {
    render(<StatusBar />);
    expect(bar()).toBeNull();
  });

  it("renders nothing for a file no preset claims", () => {
    openSurface(EDITOR_SURFACE_ID, "notes.txt");
    render(<StatusBar />);
    expect(bar()).toBeNull();
  });

  it("names the server and its state while connecting, with no session to act on", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    expect(tone()).toBe("neutral");
    expect(name()).toBe("rust-analyzer: connecting");
    expect(item()?.getAttribute("title")).toBe("rust-analyzer: connecting");
    expect(item()?.textContent).toContain("rust-analyzer");

    const menu = await openMenu();
    // No root reported yet: the item has no identity, so no restart or stop.
    expect(menuItems()).toEqual([]);
    expect(menu.textContent).toContain("Session log");
    expect(screen.getByTestId("lsp-log-empty").textContent).toBe(
      "This session logged nothing.",
    );
  });

  it("offers restart and stop once the session reports its root", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await act(async () => {
      harness.manager.acquire({
        presetId: RUST,
        path: MAIN,
        lspLanguageId: "rust",
        initializationOptions: null,
      });
      sockets[0].ready(ROOT, "/srv/workspace");
      await flush();
    });
    expect(name()).toBe("rust-analyzer: connecting");

    await openMenu();
    expect(menuItems()).toEqual(["Restart server", "Stop server"]);
  });

  it("reports ready in the success tone and lists the session's log", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    expect(tone()).toBe("success");
    expect(name()).toBe("rust-analyzer: ready");

    await act(async () => {
      sockets[0].log("warning: unused variable\n");
      clients[0].emitServerMessage("window/logMessage", {
        type: 3,
        message: "note: from the server",
      });
      await flush();
    });
    await openMenu();
    const log = screen.getByTestId("lsp-log");
    expect(
      [...log.querySelectorAll("[data-log-source]")].map((node) => [
        node.getAttribute("data-log-source"),
        node.textContent,
      ]),
    ).toEqual([
      ["stderr", "warning: unused variable\n"],
      ["server", "note: from the server"],
    ]);
    expect(screen.queryByTestId("lsp-log-empty")).toBeNull();
  });

  it("reports an exited session in the danger tone and keeps its log", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await act(async () => {
      sockets[0].log("panicked at 'boom'\n");
      sockets[0].exit(1, null, "panicked at 'boom'");
      await flush();
    });
    expect(tone()).toBe("danger");
    expect(name()).toBe("rust-analyzer: exited");

    await openMenu();
    // Dead: restart only, nothing left to stop.
    expect(menuItems()).toEqual(["Restart server"]);
    expect(screen.getByTestId("lsp-log").textContent).toContain(
      "panicked at 'boom'",
    );
  });

  it("names a failed start and reports the reason", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await act(async () => {
      sockets[0].exit(1, null, "");
      await flush();
      harness.manager.restart(RUST, ROOT);
      sockets[1].errorFrame("spawn_failed", "command not found");
      await flush();
    });
    expect(name()).toBe("rust-analyzer: failed to start");
    expect(tone()).toBe("danger");

    const menu = await openMenu();
    expect(menu.textContent).toContain("command not found");
  });

  it("reports a stopped session in the warning tone and offers start", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    const handle = await ready();
    await act(async () => {
      harness.manager.stop(RUST, ROOT);
      handle.release();
      await flush();
    });
    expect(tone()).toBe("warning");
    expect(name()).toBe("rust-analyzer: stopped");

    await openMenu();
    expect(menuItems()).toEqual(["Start server"]);
  });

  it("explains a missing server with its install hint and documentation", async () => {
    __installLspCatalogForTests([{ ...RUST_SERVER, detected: null }]);
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    expect(tone()).toBe("warning");
    expect(name()).toBe("rust-analyzer: not installed");

    const menu = await openMenu();
    expect(menu.textContent).toContain("rust-analyzer is not installed");
    expect(screen.getByTestId("lsp-install-command").textContent).toBe(
      "cargo install rust-analyzer",
    );
    // `asChild` makes the menu item the link itself.
    const docs = screen.getByRole("menuitem", { name: /Documentation/ });
    expect(docs.tagName).toBe("A");
    expect(docs.getAttribute("href")).toBe("https://ra.dev");
    expect(docs.getAttribute("target")).toBe("_blank");
    expect(docs.getAttribute("rel")).toContain("noopener");
    // Nothing to restart or stop: no session can run.
    expect(menuItems()).toEqual(["Documentation"]);
  });

  it("explains a disabled entry and offers the enable action", async () => {
    setLspEnabled(RUST, false);
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    expect(tone()).toBe("neutral");
    expect(name()).toBe("rust-analyzer: disabled");

    await openMenu();
    expect(menuItems()).toEqual(["Enable rust-analyzer"]);
  });

  it("leaves the shell without a strip when the followed tab closes", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    expect(bar()).not.toBeNull();

    act(() => closeInstance(EDITOR_SURFACE_ID, MAIN));
    await waitFor(() => expect(bar()).toBeNull());
  });
});

describe("StatusBar menu actions", () => {
  beforeEach(() => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
  });

  it("restarts the named session and reports the replacement coming up", async () => {
    render(<StatusBar />);
    await ready();
    await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "Restart server" }));

    await waitFor(() => expect(sockets).toHaveLength(2));
    expect(name()).toBe("rust-analyzer: connecting");
    await act(async () => {
      sockets[1].ready(ROOT, "/srv/workspace");
      await flush();
      clients[1].resolveReady();
      await flush();
    });
    expect(name()).toBe("rust-analyzer: ready");
  });

  it("stops the named session and starts it again from the menu", async () => {
    render(<StatusBar />);
    await ready();
    await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "Stop server" }));
    await waitFor(() => expect(name()).toBe("rust-analyzer: stopped"));

    await openMenu();
    await user.click(screen.getByRole("menuitem", { name: "Start server" }));
    // The editor still holds its handle, so start respawns the session.
    await waitFor(() => expect(sockets).toHaveLength(2));
    expect(name()).toBe("rust-analyzer: connecting");
  });

  it("enables a disabled entry through the same per-device switch", async () => {
    setLspEnabled(RUST, false);
    render(<StatusBar />);
    await openMenu();
    await user.click(
      screen.getByRole("menuitem", { name: "Enable rust-analyzer" }),
    );

    await waitFor(() => expect(isLspEnabled(RUST)).toBe(true));
    expect(name()).toBe("rust-analyzer: connecting");
  });
});

describe("StatusBar session log of the facade entry", () => {
  it("opens the output panel on the facade channel instead of listing a log", async () => {
    __installLspCatalogForTests([FACADE_SERVER]);
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await act(async () => {
      harness.manager.acquire({
        presetId: FACADE,
        path: MAIN,
        lspLanguageId: "rust",
        initializationOptions: null,
      });
      sockets[0].ready(ROOT, "/srv/workspace");
      await flush();
      clients[0].resolveReady();
      await flush();
    });
    expect(name()).toBe("VS Code extensions: ready");

    await openMenu();
    // The facade logs to an output channel, so the menu lists nothing inline.
    expect(screen.queryByTestId("lsp-log-empty")).toBeNull();
    expect(screen.queryByTestId("lsp-log")).toBeNull();

    const requested: string[] = [];
    const off = onOutputChannelRequest((name) => requested.push(name));
    await user.click(screen.getByRole("menuitem", { name: "Session log" }));
    off();

    expect(requested).toEqual(["facade"]);
    expect(harness.activateSidebarPanel).toHaveBeenCalledWith(
      "right",
      "output",
    );
  });
});

describe("StatusBar extension items", () => {
  const extItem = (id: number | string) =>
    document.querySelector(
      `[data-status-bar-item='ext:${id}']`,
    ) as HTMLElement | null;

  async function publish(entry: Record<string, unknown>) {
    await act(async () => {
      clients[0].emitServerMessage("ttyx/statusBar/setEntry", entry);
      await flush();
    });
  }

  /** Opens an extension item's tooltip popover, as hovering it does. */
  async function hover(id: number | string): Promise<HTMLElement> {
    await user.hover(extItem(id) as HTMLElement);
    return await waitFor(() => {
      const node = document.querySelector(
        `[data-status-bar-hover='ext:${id}']`,
      );
      if (node === null) throw new Error("the tooltip popover never opened");
      return node as HTMLElement;
    });
  }

  const sent = () => {
    sockets[0].sent.length = 0;
  };

  it("renders an extension item beside the LSP item and runs its own command", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await publish({
      entryId: 1,
      name: "Hello",
      text: "$(rocket) ttyx",
      tooltip: { markdown: "Say hello", trusted: false },
      alignment: "left",
      priority: 100,
      command: { id: "ttyxStatusBar.hello", title: "Hello" },
    });

    const node = extItem(1);
    expect(node).not.toBeNull();
    expect(node?.textContent).toContain("ttyx");
    expect(node?.textContent).not.toContain("$(");
    // The codicon the text leads with becomes the item's icon.
    expect(node?.querySelector("use")?.getAttribute("href")).toBe("#kit-tty");
    expect(node?.getAttribute("data-tone")).toBe("neutral");

    sent();
    await user.click(node as HTMLElement);
    expect(sockets[0].sent).toEqual([
      JSON.stringify({
        jsonrpc: "2.0",
        method: "ttyx/statusBar/activate",
        params: { command: { id: "ttyxStatusBar.hello", title: "Hello" } },
      }),
    ]);
  });

  it("shows a trusted tooltip's links and runs the command one names", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await publish({
      entryId: 2,
      name: "rust-analyzer",
      text: "$(loading~spin) rust-analyzer",
      tooltip: {
        markdown:
          'rust-analyzer is starting\n---\n[Open logs](command:ra.openLogs?%5B%22srv%22%5D "Open logs")\n[Docs](https://example.invalid)',
        trusted: true,
      },
      alignment: "left",
      priority: 0,
      command: null,
    });

    // A spinning codicon animates in place of the words it precedes.
    const icon = extItem(2)?.querySelector("svg");
    expect(icon?.getAttribute("class")).toContain("animate-spin");
    expect(extItem(2)?.textContent).toBe("rust-analyzer");

    const popover = await hover(2);
    expect(popover.textContent).toContain("rust-analyzer is starting");
    expect(popover.querySelector("hr")).not.toBeNull();
    // A plain link is not a command: it reads as its words.
    expect(popover.textContent).toContain("Docs");
    expect(screen.queryByRole("button", { name: "Docs" })).toBeNull();

    sent();
    await user.click(screen.getByRole("button", { name: "Open logs" }));
    expect(sockets[0].sent).toEqual([
      JSON.stringify({
        jsonrpc: "2.0",
        method: "ttyx/statusBar/activate",
        params: {
          command: {
            id: "ra.openLogs",
            arguments: ["srv"],
            title: "Open logs",
          },
        },
      }),
    ]);
  });

  it("leaves an untrusted tooltip's command links inert", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await publish({
      entryId: 3,
      name: "careful",
      text: "careful",
      tooltip: {
        markdown: "[Open logs](command:ra.openLogs)",
        trusted: false,
        trustedCommands: ["ra.other"],
      },
      alignment: "left",
      priority: 0,
      command: null,
    });

    const popover = await hover(3);
    expect(popover.textContent).toContain("Open logs");
    expect(screen.queryByRole("button", { name: "Open logs" })).toBeNull();

    sent();
    await user.click(popover);
    expect(sockets[0].sent).toEqual([]);
  });

  it("places right-aligned items in the trailing group with a warning tone", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await publish({
      entryId: 4,
      text: "careful",
      alignment: "right",
      priority: 0,
      backgroundColor: "statusBarItem.warningBackground",
      command: null,
    });

    const node = extItem(4);
    expect(node?.getAttribute("data-tone")).toBe("warning");
    expect(node?.closest("[data-status-bar-group='trailing']")).not.toBeNull();
  });

  it("removes an item when the extension disposes it", async () => {
    openSurface(EDITOR_SURFACE_ID, MAIN);
    render(<StatusBar />);
    await ready();
    await publish({
      entryId: 5,
      text: "temporary",
      alignment: "left",
      priority: 0,
      command: null,
    });
    expect(extItem(5)).not.toBeNull();

    await act(async () => {
      clients[0].emitServerMessage("ttyx/statusBar/disposeEntry", {
        entryId: 5,
      });
      await flush();
    });
    expect(extItem(5)).toBeNull();
  });
});

describe("StatusBar extension-host items", () => {
  const hostItem = (entryId: string) =>
    document.querySelector(
      `[data-status-bar-item='ext:host:${entryId}']`,
    ) as HTMLElement | null;

  async function publishHost(entry: {
    entryId: string;
    text: string;
    tooltip?: {
      markdown: string;
      trusted: boolean;
      trustedCommands: readonly string[] | null;
    };
    command?: { id: string; arguments: readonly unknown[] } | null;
    alignLeft?: boolean;
    priority?: number | null;
    backgroundColor?: { kind: "theme"; id: string } | null;
  }) {
    await act(async () => {
      appExtensionHosts().statusBar.port.setEntry({
        entryId: entry.entryId,
        extensionId: "odangoo.otak-monitor",
        name: "otak-monitor (Extension)",
        text: entry.text,
        tooltip: entry.tooltip ?? null,
        command: entry.command ?? null,
        color: null,
        backgroundColor: entry.backgroundColor ?? null,
        alignLeft: entry.alignLeft ?? false,
        priority: entry.priority ?? null,
        accessibilityLabel: null,
      });
    });
  }

  it("renders a host item without a followed editor and runs its command", async () => {
    const execute = vi
      .spyOn(appExtensionHosts(), "executeCommand")
      .mockResolvedValue(undefined);
    render(<StatusBar />);

    await publishHost({
      entryId: "odangoo.otak-monitor",
      text: "CPU: 04%",
      command: { id: "otak-monitor.cycleStatusBarView", arguments: [] },
      priority: 100,
      backgroundColor: { kind: "theme", id: "statusBarItem.warningBackground" },
    });

    const node = hostItem("odangoo.otak-monitor");
    expect(node).not.toBeNull();
    expect(node?.textContent).toContain("CPU: 04%");
    expect(node?.getAttribute("data-tone")).toBe("warning");
    expect(node?.closest("[data-status-bar-group='trailing']")).not.toBeNull();

    await user.click(node as HTMLElement);
    expect(execute).toHaveBeenCalledWith("otak-monitor.cycleStatusBarView", []);
  });

  it("runs a trusted tooltip's command link in the extension host", async () => {
    const execute = vi
      .spyOn(appExtensionHosts(), "executeCommand")
      .mockResolvedValue(undefined);
    render(<StatusBar />);

    await publishHost({
      entryId: "odangoo.otak-monitor",
      text: "CPU: 04%",
      tooltip: {
        markdown:
          '[Settings](command:workbench.action.openSettings?%5B%22otakMonitor%22%5D "Open settings")',
        trusted: true,
        trustedCommands: null,
      },
    });

    await user.hover(hostItem("odangoo.otak-monitor") as HTMLElement);
    const popover = await waitFor(() => {
      const node = document.querySelector(
        "[data-status-bar-hover='ext:host:odangoo.otak-monitor']",
      );
      if (node === null) throw new Error("the tooltip popover never opened");
      return node as HTMLElement;
    });
    await user.click(
      Array.from(popover.querySelectorAll("button")).find(
        (button) => button.textContent === "Settings",
      ) as HTMLButtonElement,
    );
    expect(execute).toHaveBeenCalledWith("workbench.action.openSettings", [
      "otakMonitor",
    ]);
  });
});
