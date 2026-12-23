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
  scanOf,
  type WorkerHarness,
  workerExtension,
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

function entry(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "acme.tool",
    namespace: "acme",
    name: "tool",
    version: "2.0.0",
    displayName: "Acme Tool",
    description: "A tool",
    publisher: "acme",
    publisherDisplayName: "Acme Corp",
    verified: true,
    downloadCount: 120,
    averageRating: 4.5,
    timestamp: "2026-01-01T00:00:00Z",
    iconPath: "/api/acme/tool/2.0.0/file/icon.png",
    deprecated: false,
    license: "MIT",
    categories: ["Other"],
    tags: ["tool"],
    runnable: true,
    compatible: true,
    engineRange: "^1.100.0",
    dependencies: [],
    ...overrides,
  };
}

/** A scan description for an extension the gallery installed. */
function description(id: string, version: string): Record<string, unknown> {
  const dot = id.indexOf(".");
  return {
    identifier: { value: id },
    name: id.slice(dot + 1),
    publisher: id.slice(0, dot),
    displayName: id,
    version,
    browser: "./browser.js",
    extensionKind: ["workspace"],
    activationEvents: [],
    extensionLocation: {
      $mid: 1,
      scheme: "vscode-remote",
      authority: "ttyx",
      path: `/srv/extensions/${id}-${version}`,
      query: "",
      fragment: "",
    },
  };
}

interface GalleryStub {
  /** The page the search route answers, or null for an unavailable registry. */
  page: Record<string, unknown>[] | null;
  searchStatus: number;
  /** The status and body the install route answers. */
  install: { status: number; body?: unknown };
  uninstall: { status: number; body?: unknown };
  /** Holds the install route until the test releases it. */
  hold: Promise<void> | null;
}

interface ServerStub {
  readonly urls: string[];
  readonly gallery: GalleryStub;
  installed: unknown[];
}

/** The routes the hosts and the marketplace read, plus the mutations. */
function stubServer(
  installed: readonly unknown[],
  overrides: { status?: VscodeStatus; gallery?: Partial<GalleryStub> } = {},
): ServerStub {
  const stub: ServerStub = {
    urls: [],
    installed: [...installed],
    gallery: {
      page: [entry()],
      searchStatus: 200,
      install: { status: 200 },
      uninstall: { status: 200 },
      hold: null,
      ...overrides.gallery,
    },
  };
  const reported = overrides.status ?? status();
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      stub.urls.push(url);
      const path = url.split("?")[0];
      if (path.endsWith("/api/vscode/status")) return json(reported);
      if (path.endsWith("/token")) return json({ token: "dXNlcjpwYXNz" });
      if (path.endsWith("/api/files/root")) return json({ path: "/srv/root" });
      if (path.endsWith("/api/vscode/scan-extensions")) {
        return json(scanOf(stub.installed));
      }
      if (path.endsWith("/api/vscode/gallery/search")) {
        const { page } = stub.gallery;
        return page === null
          ? json(
              {
                error: "gallery_unreachable",
                message: "no route to the registry",
              },
              502,
            )
          : json({
              registry: "https://open-vsx.org",
              offset: 0,
              totalSize: page.length,
              extensions: page,
            });
      }
      if (path.endsWith("/api/vscode/extensions/install")) {
        if (stub.gallery.hold) await stub.gallery.hold;
        const body = JSON.parse(String(init?.body ?? "{}")) as {
          id: string;
          version?: string;
        };
        if (stub.gallery.install.status !== 200) {
          return json(
            stub.gallery.install.body ?? {
              error: "vscode_operation_failed",
              message: "the VS Code server is not running",
            },
            stub.gallery.install.status,
          );
        }
        stub.installed.push(description(body.id, body.version ?? "1.0.0"));
        return json({
          registry: "https://open-vsx.org",
          results: [
            { id: body.id, version: body.version ?? "1.0.0", ok: true },
          ],
        });
      }
      if (path.endsWith("/api/vscode/extensions/uninstall")) {
        const body = JSON.parse(String(init?.body ?? "{}")) as { id: string };
        if (stub.gallery.uninstall.status !== 200) {
          return json(
            stub.gallery.uninstall.body ?? { error: "gallery_not_installed" },
            stub.gallery.uninstall.status,
          );
        }
        if (stub.gallery.uninstall.body !== undefined) {
          return json(stub.gallery.uninstall.body);
        }
        stub.installed = stub.installed.filter(
          (extension) =>
            (extension as { identifier: { value: string } }).identifier
              .value !== body.id,
        );
        return json({
          registry: "https://open-vsx.org",
          results: [{ id: body.id, version: "1.0.0", ok: true }],
        });
      }
      if (url.includes("/api/files/mkdir")) return json({ path: "" });
      return json({}, 404);
    }),
  );
  return stub;
}

const workers: WorkerHarness[] = [];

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
          new PortChannel(this.port, "marketplace worker"),
        );
        workers.push({ worker: this, calls });
      }
    },
  );
}

const scans = (server: ServerStub): number =>
  server.urls.filter((url) => url.endsWith("/api/vscode/scan-extensions"))
    .length;

const row = (id: string): HTMLElement =>
  screen.getByTestId(`marketplace-row-${id}`);

const openMarketplace = async (): Promise<void> => {
  fireEvent.click(screen.getByRole("tab", { name: "Marketplace" }));
  await screen.findByTestId("marketplace");
};

beforeEach(() => {
  __resetExtensionHostForTests();
  __resetAppExtensionHostsForTests();
  localStorage.clear();
  workers.length = 0;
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

describe("ExtensionsSection marketplace", () => {
  it("opens on the installed view, and a marketplace row shows its fields and one action", async () => {
    stubServer([workerExtension]);
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);

    expect(
      screen
        .getByRole("tab", { name: "Installed" })
        .getAttribute("aria-selected"),
    ).toBe("true");
    expect(screen.queryByTestId("marketplace")).toBeNull();

    await openMarketplace();

    const listed = await screen.findByTestId("marketplace-row-acme.tool");
    expect(listed.textContent).toContain("Acme Tool");
    expect(listed.textContent).toContain("Acme Corp");
    expect(listed.textContent).toContain("verified");
    expect(listed.textContent).toContain("2.0.0");
    expect(
      within(listed).getByTestId("marketplace-facts-acme.tool").textContent,
    ).toContain("Runs in ttyx");
    expect(
      within(listed)
        .getByTestId("marketplace-icon-acme.tool")
        .getAttribute("src"),
    ).toBe(
      "/api/vscode/gallery/icon?path=%2Fapi%2Facme%2Ftool%2F2.0.0%2Ffile%2Ficon.png",
    );
    expect(
      within(listed).getByTestId("marketplace-action-acme.tool").textContent,
    ).toBe("Install");
    expect(within(listed).getAllByRole("button")).toHaveLength(1);
  });

  it("offers removal for what the hosts' own scan reports installed", async () => {
    stubServer([workerExtension], {
      gallery: {
        page: [entry({ id: "acme.ui", name: "ui", version: "1.0.0" })],
      },
    });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();

    const installed = await screen.findByTestId("marketplace-row-acme.ui");
    expect(
      within(installed).getByTestId("marketplace-action-acme.ui").textContent,
    ).toBe("Remove");
  });

  it("offers an update when the registry holds another version", async () => {
    stubServer([workerExtension], {
      gallery: {
        page: [entry({ id: "acme.ui", name: "ui", version: "1.2.0" })],
      },
    });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();

    const installed = await screen.findByTestId("marketplace-row-acme.ui");
    expect(
      within(installed).getByTestId("marketplace-action-acme.ui").textContent,
    ).toBe("Update to 1.2.0");
  });

  it("hides what ttyx cannot run until the filter is switched off", async () => {
    stubServer([], {
      gallery: {
        page: [
          entry({ id: "acme.runs", name: "runs" }),
          entry({ id: "acme.node", name: "node", runnable: false }),
          entry({
            id: "acme.unknown",
            name: "unknown",
            runnable: null,
            compatible: null,
          }),
        ],
      },
    });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();

    await screen.findByTestId("marketplace-row-acme.runs");
    // An unknown row stays: an unreadable manifest is not a reason to hide one.
    expect(screen.getByTestId("marketplace-row-acme.unknown")).toBeTruthy();
    expect(screen.queryByTestId("marketplace-row-acme.node")).toBeNull();
    expect(
      screen.getByTestId("marketplace-facts-acme.unknown").textContent,
    ).toContain("unknown");

    fireEvent.click(screen.getByTestId("marketplace-filter"));

    expect(await screen.findByTestId("marketplace-row-acme.node")).toBeTruthy();
    expect(
      screen.getByTestId("marketplace-facts-acme.node").textContent,
    ).toContain("Does not run in ttyx");
  });

  it("says so when no result can run, and offers every result", async () => {
    stubServer([], {
      gallery: {
        page: [entry({ id: "acme.node", name: "node", runnable: false })],
      },
    });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();

    const note = await screen.findByTestId("marketplace-none-runnable");
    expect(note.textContent).toContain(
      "No result on this page can run in ttyx",
    );
    expect(screen.queryByTestId("marketplace-row-acme.node")).toBeNull();

    fireEvent.click(
      within(note).getByRole("button", { name: "Show every result" }),
    );

    expect(await screen.findByTestId("marketplace-row-acme.node")).toBeTruthy();
  });

  it("installs in one action, offers no second one while it runs, and re-bootstraps the hosts", async () => {
    let release: () => void = () => {};
    const hold = new Promise<void>((resolve) => {
      release = resolve;
    });
    const server = stubServer([], { gallery: { hold } });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();
    await screen.findByTestId("marketplace-row-acme.tool");
    const before = scans(server);

    fireEvent.click(screen.getByTestId("marketplace-action-acme.tool"));

    expect(
      await screen.findByTestId("marketplace-progress-acme.tool"),
    ).toBeTruthy();
    expect(screen.queryByTestId("marketplace-action-acme.tool")).toBeNull();

    release();
    await vi.waitFor(() =>
      expect(
        within(row("acme.tool")).getByTestId("marketplace-action-acme.tool")
          .textContent,
      ).toBe("Remove"),
    );
    expect(scans(server)).toBe(before + 1);
    expect(appExtensionHosts().state().partition).not.toBeNull();
  });

  it("reports a refused removal on the row and leaves the running sessions alone", async () => {
    const server = stubServer([workerExtension], {
      gallery: {
        page: [entry({ id: "acme.ui", name: "ui", version: "1.0.0" })],
        uninstall: {
          status: 200,
          body: {
            registry: "https://open-vsx.org",
            results: [
              {
                id: "acme.ui",
                version: "1.0.0",
                ok: false,
                error:
                  "Cannot uninstall 'acme.ui' extension. 'acme.app' extension depends on this.",
              },
            ],
          },
        },
      },
    });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();
    await screen.findByTestId("marketplace-row-acme.ui");
    const before = scans(server);

    fireEvent.click(screen.getByTestId("marketplace-action-acme.ui"));

    const failure = await screen.findByTestId("marketplace-error-acme.ui");
    expect(failure.textContent).toContain("depends on this");
    expect(scans(server)).toBe(before);
    expect(
      within(row("acme.ui")).getByTestId("marketplace-action-acme.ui")
        .textContent,
    ).toBe("Remove");
  });

  it("reports a failed install on the row and ends no session", async () => {
    const server = stubServer([], { gallery: { install: { status: 503 } } });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();
    await screen.findByTestId("marketplace-row-acme.tool");
    const before = scans(server);

    fireEvent.click(screen.getByTestId("marketplace-action-acme.tool"));

    const failure = await screen.findByTestId("marketplace-error-acme.tool");
    expect(failure.textContent).toContain("not running");
    expect(scans(server)).toBe(before);
    expect(
      within(row("acme.tool")).getByTestId("marketplace-action-acme.tool")
        .textContent,
    ).toBe("Install");
  });

  it("reports an unavailable registry with a retry, and the installed view still lists", async () => {
    const server = stubServer([workerExtension], { gallery: { page: null } });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();

    const note = await screen.findByTestId("marketplace-unavailable");
    expect(note.textContent).toContain("not an empty gallery");
    expect(screen.queryByTestId("marketplace-row-acme.tool")).toBeNull();

    // The installed view is unaffected by the registry.
    fireEvent.click(screen.getByRole("tab", { name: "Installed" }));
    expect(await screen.findByTestId("extension-row-acme.ui")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Marketplace" }));
    server.gallery.page = [entry()];
    fireEvent.click(
      within(await screen.findByTestId("marketplace-unavailable")).getByRole(
        "button",
        { name: "Retry" },
      ),
    );

    expect(await screen.findByTestId("marketplace-row-acme.tool")).toBeTruthy();
  });

  it("says installed extensions are not hosted while the opt-in is off", async () => {
    stubServer([], { status: status({ browserExtensionHost: false }) });
    await loadExtensionHostFlag();

    render(<ExtensionsSection />);
    await openMarketplace();

    const note = await screen.findByTestId("marketplace-not-hosted");
    expect(note.textContent).toContain("not hosted");
  });
});
