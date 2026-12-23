import { MessageChannel } from "node:worker_threads";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { PortChannel } from "@ttyx/extension-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeWorker } from "../../../../../../../extension-host/tests/support/fake-worker.js";
import {
  answeringPeer,
  extensionIds,
  type NodeHarness,
  nodeExtension,
  nodeHarness,
  pipeScanOf,
  scanOf,
  unhostedExtension,
  type WorkerHarness,
  workerExtension,
  workerInitData,
} from "../../../../../../../vscode/browser/tests/support.js";
import {
  __resetAppExtensionHostsForTests,
  appExtensionHosts,
} from "../../../../../extensionHost/appHosts";
import {
  __resetExtensionHostForTests,
  loadExtensionHostFlag,
} from "../../../../../extensionHost/hostSessions";
import type { VscodeStatus } from "../../../../../utils/vscodeApi";
import { ExtensionsSection } from "../ExtensionsSection";

// jsdom has no message ports, which the worker fake carries its frames over,
// and the bytes those ports and the socket deliver belong to Node's realm.
const native = {
  ArrayBuffer: Buffer.alloc(0).buffer.constructor,
  Uint8Array: Object.getPrototypeOf(Buffer),
};

function stubNodeRealms(): void {
  vi.stubGlobal("MessageChannel", MessageChannel);
  vi.stubGlobal("ArrayBuffer", native.ArrayBuffer);
  vi.stubGlobal("Uint8Array", native.Uint8Array);
}

stubNodeRealms();

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function status(overrides: Partial<VscodeStatus> = {}): VscodeStatus {
  return {
    configured: true,
    state: "running",
    pid: 4242,
    baseUrl: "http://127.0.0.1:9000",
    relayAddress: null,
    restarts: 0,
    lastError: null,
    browserExtensionHost: true,
    extensionsDir: "/srv/extensions",
    ...overrides,
  };
}

interface ServerStub {
  readonly urls: string[];
  scanStatus: number;
}

/** The routes the hosts read, plus the file API they write through. */
function stubServer(
  extensions: readonly unknown[],
  overrides: { status?: VscodeStatus; scanStatus?: number } = {},
): ServerStub {
  const stub: ServerStub = {
    urls: [],
    scanStatus: overrides.scanStatus ?? 200,
  };
  const reported = overrides.status ?? status();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      stub.urls.push(url);
      if (url.endsWith("/api/vscode/status")) return json(reported);
      if (url.endsWith("/token")) return json({ token: "dXNlcjpwYXNz" });
      if (url.split("?")[0].endsWith("/api/files/root")) {
        return json({ path: "/srv/root" });
      }
      if (url.endsWith("/api/vscode/scan-extensions")) {
        return stub.scanStatus === 200
          ? json(scanOf(extensions))
          : json(
              { message: "the VS Code server is not running" },
              stub.scanStatus,
            );
      }
      if (url.includes("/api/files/mkdir")) return json({ path: "" });
      return json({}, 404);
    }),
  );
  return stub;
}

const workers: WorkerHarness[] = [];
const nodes: NodeHarness[] = [];
let pipeScan = pipeScanOf([]);

/** The transports the app mints by default, over the fakes the tests drive. */
function stubTransports(): void {
  let next = 0;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL(): string {
        return `blob:ttyx/${next++}`;
      }
      static revokeObjectURL(): void {}
    },
  );
  vi.stubGlobal(
    "Worker",
    class extends FakeWorker {
      constructor() {
        super();
        const calls = answeringPeer(
          new PortChannel(this.port, "section worker"),
        );
        workers.push({ worker: this, calls });
      }
    },
  );
  // The app mints `new WebSocket(url)`; the fake leg is what it hands back.
  vi.stubGlobal("WebSocket", function socketStub() {
    const harness = nodeHarness();
    nodes.push(harness);
    // The host attaches its listeners once the socket is in hand, so the leg
    // only starts after that.
    setTimeout(() => {
      harness.runtime.socket.open();
      harness.runtime.scan({ type: "ttyx/pipe-scan", ...pipeScan });
      harness.runtime.ready();
      harness.runtime.initialized();
    }, 0);
    return harness.runtime.socket;
  });
}

const panel = (kind: "worker" | "node"): HTMLElement =>
  screen.getByTestId(`extensions-panel-${kind}`);

const rowsIn = (kind: "worker" | "node"): string[] =>
  [...panel(kind).querySelectorAll("[data-testid^='extension-row-']")].map(
    (row) => row.getAttribute("data-testid") ?? "",
  );

beforeEach(() => {
  __resetExtensionHostForTests();
  __resetAppExtensionHostsForTests();
  localStorage.clear();
  workers.length = 0;
  nodes.length = 0;
  pipeScan = pipeScanOf([]);
  stubTransports();
});

afterEach(() => {
  cleanup();
  appExtensionHosts().end("the test ended");
  __resetAppExtensionHostsForTests();
  __resetExtensionHostForTests();
  vi.unstubAllGlobals();
  stubNodeRealms();
});

describe("ExtensionsSection", () => {
  it("lists each kind's extensions under its own tab", async () => {
    stubServer([workerExtension, nodeExtension]);
    pipeScan = pipeScanOf([workerExtension, nodeExtension]);
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);

    await vi.waitFor(() =>
      expect(rowsIn("worker")).toEqual(["extension-row-acme.ui"]),
    );
    expect(rowsIn("node")).toEqual(["extension-row-acme.workspace"]);

    // A row carries the name, the publisher, the version and the kind.
    const row = within(panel("worker")).getByTestId("extension-row-acme.ui");
    expect(row.textContent).toContain("ui");
    expect(row.textContent).toContain("acme");
    expect(row.textContent).toContain("1.0.0");
    expect(row.textContent).toContain("browser");
    expect(
      within(panel("node")).getByTestId("extension-row-acme.workspace")
        .textContent,
    ).toContain("node");

    // The browser tab is the one open; the node panel waits behind its tab.
    expect(
      screen
        .getByRole("tab", { name: "Browser" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(panel("worker").hidden).toBe(false);
    expect(panel("node").hidden).toBe(true);

    fireEvent.click(screen.getByRole("tab", { name: "Node" }));
    expect(panel("node").hidden).toBe(false);
    expect(panel("worker").hidden).toBe(true);
    expect(rowsIn("node")).toEqual(["extension-row-acme.workspace"]);
  });

  it("says so when a kind has no extension, without listing the other kind's", async () => {
    stubServer([workerExtension]);
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);

    await vi.waitFor(() =>
      expect(rowsIn("worker")).toEqual(["extension-row-acme.ui"]),
    );
    expect(rowsIn("node")).toEqual([]);
    expect(
      within(panel("node")).getByTestId("extensions-empty-node").textContent,
    ).toContain("No installed extension resolves to the node kind.");
  });

  it("shows an extension no kind can host with the reason it is not hosted", async () => {
    stubServer([workerExtension, unhostedExtension]);
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);

    const unhosted = await screen.findByTestId("extensions-unhosted");
    const row = within(unhosted).getByTestId("extension-row-acme.none");
    expect(row.textContent).toContain("none");
    expect(row.textContent).toContain(
      "the extension has no entry point for a kind it declares",
    );
    // It is in neither kind's list: no host was initialized with it.
    expect(rowsIn("worker")).toEqual(["extension-row-acme.ui"]);
    expect(rowsIn("node")).toEqual([]);
    await vi.waitFor(() =>
      expect(extensionIds(workerInitData(workers[0]))).toEqual(["acme.ui"]),
    );
  });

  it("renders the name and icon the description's manifest carries", async () => {
    const decorated = {
      ...workerExtension,
      displayName: "Acme UI",
      publisherDisplayName: "Acme Corp",
      icon: "media/icon.png",
      extensionLocation: {
        $mid: 1,
        scheme: "vscode-remote",
        authority: "ttyx",
        path: "/srv/extensions/acme.ui-1.0.0",
        query: "",
        fragment: "",
      },
    };
    const server = stubServer([decorated, nodeExtension]);
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);

    const row = await screen.findByTestId("extension-row-acme.ui");
    expect(row.textContent).toContain("Acme UI");
    expect(row.textContent).toContain("Acme Corp");
    // The icon is served by the resource route, addressed by the extension's
    // directory under the root the route names.
    expect(
      within(row).getByTestId("extension-icon-acme.ui").getAttribute("src"),
    ).toBe("/api/vscode/ext/$GLOBAL/acme.ui-1.0.0/media/icon.png");
    // The manifest came with the description: no second read of package.json.
    expect(server.urls.some((url) => url.includes("package.json"))).toBe(false);

    // A manifest with no display name or icon: the name it declares, no image.
    const plain = screen.getByTestId("extension-row-acme.workspace");
    expect(plain.textContent).toContain("workspace");
    expect(
      within(plain).queryByTestId("extension-icon-acme.workspace"),
    ).toBeNull();
  });

  it("reports an unavailable scan rather than an empty list, and retries", async () => {
    const server = stubServer([workerExtension], { scanStatus: 503 });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);

    const note = await screen.findByTestId("extensions-unavailable");
    expect(note.textContent).toContain("could not be loaded");
    expect(note.textContent).toContain("the VS Code server is not running");
    // No list at all: neither rows nor a claim that nothing is installed.
    expect(screen.queryByTestId("extensions-panel-worker")).toBeNull();
    expect(screen.queryByTestId("extensions-empty-worker")).toBeNull();

    server.scanStatus = 200;
    fireEvent.click(within(note).getByRole("button", { name: "Retry" }));

    await vi.waitFor(() =>
      expect(rowsIn("worker")).toEqual(["extension-row-acme.ui"]),
    );
    expect(screen.queryByTestId("extensions-unavailable")).toBeNull();
  });

  it("lists the browser kind's host and the node kind the app does not host", async () => {
    const server = stubServer([
      workerExtension,
      nodeExtension,
      unhostedExtension,
    ]);
    pipeScan = pipeScanOf([workerExtension, nodeExtension, unhostedExtension]);
    await loadExtensionHostFlag();

    const { unmount } = render(<ExtensionsSection />);

    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual(["worker"]),
    );
    const hosted = (ids: string[]): string[] =>
      ids.map((id) => `extension-row-${id}`);
    await vi.waitFor(() =>
      expect(rowsIn("worker")).toEqual(
        hosted(extensionIds(workerInitData(workers[0]))),
      ),
    );
    // The node tab still lists what is installed and resolves to the node
    // kind; the app starts no node session for it.
    expect(rowsIn("node")).toEqual(["extension-row-acme.workspace"]);
    expect(nodes).toHaveLength(0);

    // One scan, the hosts' own: the section never asks on its own account.
    const scans = (): number =>
      server.urls.filter((url) => url.endsWith("/api/vscode/scan-extensions"))
        .length;
    expect(scans()).toBe(1);

    // Reopening it leaves the running session and its scan untouched.
    unmount();
    render(<ExtensionsSection />);
    expect(rowsIn("node")).toEqual(["extension-row-acme.workspace"]);
    expect(scans()).toBe(1);
    expect(appExtensionHosts().state().running).toEqual(["worker"]);
    expect(workers).toHaveLength(1);
    expect(nodes).toHaveLength(0);
  });
});
