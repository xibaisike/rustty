import { MessageChannel } from "node:worker_threads";
import { PortChannel } from "@ttyx/extension-host";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FakeWorker } from "../../../../extension-host/tests/support/fake-worker.js";
import {
  answeringPeer,
  extensionIds,
  nodeExtension,
  nodeInitData,
  pipeScanOf,
  scanOf,
  transportFactory,
  workerExtension,
  workerInitData,
} from "../../../../vscode/browser/tests/support.js";
import { extensionIconThemeModel } from "../../models/ExtensionIconThemeModel";
import { productIconThemeModel } from "../../models/ProductIconThemeModel";
import { projectsApi } from "../../projects/ProjectsController";
import { __resetProjectsForTests } from "../../projects/projectsStore";
import type { VscodeStatus } from "../../utils/vscodeApi";
import {
  __resetAppExtensionHostsForTests,
  type AppExtensionHostDeps,
  type AppExtensionHosts,
  appExtensionHosts,
  createAppExtensionHosts,
  startAppExtensionHosts,
} from "../appHosts";
import {
  __resetExtensionHostForTests,
  loadExtensionHostFlag,
} from "../hostSessions";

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

const FILE_ROOT = "/srv/root";
const TOKEN = "dXNlcjpwYXNz";

/** The URL's route, without its query — the stub matches on the route. */
const routeOf = (url: string): string => url.split("?")[0];

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

interface ServerStub {
  /** Every URL the app asked for, in order. */
  readonly urls: string[];
  status: VscodeStatus;
  scanStatus: number;
  root: string;
  // The root each project reports, keyed by project id.
  roots: Record<string, string>;
  /** Extension resource responses, keyed by the full request URL. */
  files: Record<string, unknown>;
}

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

/** The routes the app's hosts read, plus the file API they write through. */
function stubServer(
  extensions: readonly unknown[],
  overrides: Partial<ServerStub> = {},
): ServerStub {
  const stub: ServerStub = {
    urls: [],
    status: status(),
    scanStatus: 200,
    root: FILE_ROOT,
    roots: {},
    files: {},
    ...overrides,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      stub.urls.push(url);
      if (url.endsWith("/api/vscode/status")) return json(stub.status);
      if (url.endsWith("/token")) return json({ token: TOKEN });
      if (routeOf(url).endsWith("/api/files/root")) {
        const project = new URL(url, "http://localhost:3000").searchParams.get(
          "project",
        );
        return json({
          path:
            (project !== null ? stub.roots[project] : undefined) ?? stub.root,
        });
      }
      if (url.endsWith("/api/vscode/scan-extensions")) {
        return stub.scanStatus === 200
          ? json(scanOf(extensions))
          : json(
              { message: "the VS Code server is not running" },
              stub.scanStatus,
            );
      }
      if (url.includes("/api/files/mkdir")) {
        const path = new URL(url, "http://localhost:3000").searchParams.get(
          "path",
        );
        return json({ path: path ?? "" });
      }
      if (url.includes("/api/vscode/ext/")) {
        const file = stub.files[url];
        return file === undefined ? json({}, 404) : json(file);
      }
      return json({}, 404);
    }),
  );
  return stub;
}

/** How many times the app read the supervisor's status. */
const statusReads = (server: ServerStub): number =>
  server.urls.filter((url) => url.endsWith("/api/vscode/status")).length;

interface MintedWorker {
  readonly url: string;
  readonly options: unknown;
  readonly blob: Blob;
}

const minted: MintedWorker[] = [];
const hosts: AppExtensionHosts[] = [];
const watchers: (() => void)[] = [];

/** The worker the default transport mints, with the bootstrap it was given. */
function stubWorker(): void {
  const blobs = new Map<string, Blob>();
  let next = 0;
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL(blob: Blob): string {
        const url = `blob:ttyx/${next++}`;
        blobs.set(url, blob);
        return url;
      }
      static revokeObjectURL(): void {}
    },
  );
  vi.stubGlobal(
    "Worker",
    class extends FakeWorker {
      constructor(url: string, options: unknown) {
        super();
        answeringPeer(new PortChannel(this.port, "app worker"));
        minted.push({ url, options, blob: blobs.get(url) as Blob });
      }
    },
  );
}

function makeHosts(deps: AppExtensionHostDeps = {}): AppExtensionHosts {
  const created = createAppExtensionHosts(deps);
  hosts.push(created);
  return created;
}

beforeEach(() => {
  __resetExtensionHostForTests();
  __resetAppExtensionHostsForTests();
  localStorage.clear();
  __resetProjectsForTests();
  stubWorker();
});

afterEach(() => {
  for (const stop of watchers.splice(0)) stop();
  for (const host of hosts.splice(0)) host.end("the test ended");
  appExtensionHosts().end("the test ended");
  minted.length = 0;
  vi.unstubAllGlobals();
  stubNodeRealms();
});

describe("the app's extension hosts", () => {
  it("attaches nothing while the server's opt-in is off", async () => {
    const server = stubServer([workerExtension, nodeExtension], {
      status: status({ browserExtensionHost: false }),
    });

    const stop = await startAppExtensionHosts({ pollMs: 5 });
    watchers.push(stop);

    expect(appExtensionHosts().state().running).toEqual([]);
    expect(minted).toHaveLength(0);
    // One status read, and nothing else: no scan, no file root, no transport.
    expect(server.urls).toEqual(["/api/vscode/status"]);
  });

  it("scans for the dialog while the opt-in is off, and starts nothing", async () => {
    const server = stubServer([workerExtension, nodeExtension], {
      status: status({ browserExtensionHost: false }),
    });
    await loadExtensionHostFlag();
    const factory = transportFactory(
      pipeScanOf([workerExtension, nodeExtension]),
    );
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.scan?.extensions).toHaveLength(2);
    expect(state.running).toEqual([]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
    expect(
      server.urls.some((url) => routeOf(url).endsWith("/api/files/root")),
    ).toBe(false);
  });

  it("hosts the browser kind over ttyx's ports and its configured file root", async () => {
    const server = stubServer([workerExtension, nodeExtension]);
    await loadExtensionHostFlag();
    const factory = transportFactory(
      pipeScanOf([workerExtension, nodeExtension]),
    );
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.running).toEqual(["worker", "node"]);
    expect(state.failures).toEqual([]);
    const worker = workerInitData(factory.workers[0]);
    expect(extensionIds(worker)).toEqual(["acme.ui"]);
    expect(worker.remote.authority).toBe("ttyx");
    expect(worker.workspace.folders).toEqual([
      {
        uri: {
          $mid: 1,
          scheme: "vscode-remote",
          authority: "ttyx",
          path: FILE_ROOT,
          query: "",
          fragment: "",
        },
        name: "root",
        index: 0,
      },
    ]);
    expect(worker.logsLocation.path).toBe(`${FILE_ROOT}/.ttyx/extension-host`);
    // The logs directory was created through ttyx's own file API.
    expect(
      server.urls.some((url) =>
        url.includes(
          "/api/files/mkdir?project=default&path=.ttyx%2Fextension-host",
        ),
      ),
    ).toBe(true);
  });

  it("loads icon themes contributed by the bootstrapped scan", async () => {
    const extension = {
      ...workerExtension,
      extensionLocation: { path: "$GLOBAL/acme.ui-1.0.0" },
      contributes: {
        iconThemes: [
          {
            id: "acme-icons",
            label: "Acme Icons",
            path: "./themes/icons.json",
          },
        ],
      },
    };
    const themeUrl = "/api/vscode/ext/$GLOBAL/acme.ui-1.0.0/themes/icons.json";
    stubServer([extension], {
      files: {
        [themeUrl]: {
          file: "f",
          iconDefinitions: { f: { iconPath: "./icons/f.svg" } },
        },
      },
    });
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([extension]));
    const host = makeHosts({ transports: factory.transports });

    await host.rebootstrap();

    await vi.waitFor(() =>
      expect(extensionIconThemeModel.getSnapshot().status).toBe("ready"),
    );
    const [theme] = extensionIconThemeModel.getSnapshot().iconThemes;
    expect(theme).toMatchObject({
      id: "acme-icons",
      name: "Acme Icons",
      defaults: { file: "f" },
      glyphs: {
        f: {
          asset: "f.svg",
          url: "/api/vscode/ext/$GLOBAL/acme.ui-1.0.0/themes/icons/f.svg",
        },
      },
    });
  });

  it("loads product icon themes contributed by the bootstrapped scan", async () => {
    const extension = {
      ...workerExtension,
      extensionLocation: { path: "$GLOBAL/antfu.icons-carbon-0.1.0" },
      contributes: {
        productIconThemes: [
          {
            id: "icons-carbon",
            label: "Carbon Icons",
            path: "./icons-carbon.json",
          },
        ],
      },
    };
    const themeUrl =
      "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.json";
    stubServer([extension], {
      files: {
        [themeUrl]: {
          fonts: [
            {
              id: "icons-carbon",
              src: [{ path: "./icons-carbon.woff", format: "woff" }],
            },
          ],
          iconDefinitions: {
            files: { fontCharacter: "\\e000" },
          },
        },
      },
    });
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([extension]));
    const host = makeHosts({ transports: factory.transports });

    await host.rebootstrap();

    await vi.waitFor(() =>
      expect(productIconThemeModel.getSnapshot().status).toBe("ready"),
    );
    const [theme] = productIconThemeModel.getSnapshot().productIconThemes;
    expect(theme).toMatchObject({
      id: "icons-carbon",
      name: "Carbon Icons",
      fonts: [
        {
          sources: [
            {
              url: "/api/vscode/ext/$GLOBAL/antfu.icons-carbon-0.1.0/icons-carbon.woff",
              format: "woff",
            },
          ],
          weight: "normal",
          style: "normal",
        },
      ],
      glyphs: {
        files: {
          character: "\ue000",
          fontWeight: "normal",
          fontStyle: "normal",
        },
      },
    });
    expect(theme?.fonts[0]?.family).toMatch(/^ttyx-product-icon-/);
    expect(theme?.glyphs.files?.fontFamily).toBe(theme?.fonts[0]?.family);
  });

  it("hosts the node kind over the same workspace folder", async () => {
    stubServer([nodeExtension]);
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([nodeExtension]));
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.running).toEqual(["node"]);
    expect(state.failures).toEqual([]);
    const node = nodeInitData(factory.nodes[0]);
    expect(extensionIds(node)).toEqual(["acme.workspace"]);
    expect(node.workspace.folders).toEqual([
      {
        uri: {
          $mid: 1,
          scheme: "vscode-remote",
          authority: "ttyx",
          path: FILE_ROOT,
          query: "",
          fragment: "",
        },
        name: "root",
        index: 0,
      },
    ]);
  });

  it("hosts the active project's root and bootstraps again when the project changes", async () => {
    const server = stubServer([workerExtension], {
      roots: { default: "/srv/root", docs: "/srv/docs" },
    });
    projectsApi.setProjects([
      { id: "default", alias: "Workspace", path: "/srv/root" },
      { id: "docs", alias: "Docs", path: "/srv/docs" },
    ]);
    projectsApi.chooseProject("default");
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([workerExtension]));
    const host = makeHosts({ transports: factory.transports });

    const first = await host.rebootstrap();
    expect(first.running).toEqual(["worker"]);
    expect(
      workerInitData(factory.workers[0]).workspace.folders[0].uri.path,
    ).toBe("/srv/root");

    projectsApi.chooseProject("docs");

    // The change ended the running session and bootstrapped again against
    // the new project's root.
    await vi.waitFor(() => expect(factory.workers).toHaveLength(2));
    await vi.waitFor(() =>
      expect(factory.workers[0].worker.terminated).toBe(true),
    );
    await vi.waitFor(() => expect(host.state().running).toEqual(["worker"]));
    expect(
      workerInitData(factory.workers[1]).workspace.folders[0].uri.path,
    ).toBe("/srv/docs");
    // The ports the new session was given address the new project as well.
    expect(
      server.urls.some((url) => url.includes("/api/files/mkdir?project=docs")),
    ).toBe(true);
  });

  it("starts nothing when no installed extension ships an entry point", async () => {
    const unhosted = {
      identifier: { value: "acme.none", _lower: "acme.none" },
      name: "none",
      publisher: "acme",
      version: "1.0.0",
      extensionKind: ["ui"],
      activationEvents: [],
    };
    stubServer([unhosted]);
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([unhosted]));
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.running).toEqual([]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
    // The dialog still describes what is installed.
    expect(state.partition?.unhosted).toHaveLength(1);
  });

  it("hosts an extension that prefers the workspace side in the browser worker", async () => {
    const both = { ...nodeExtension, browser: "./dist/browser.js" };
    stubServer([both]);
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([both]));
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.running).toEqual(["worker"]);
    expect(factory.nodes).toHaveLength(0);
    expect(extensionIds(workerInitData(factory.workers[0]))).toEqual([
      "acme.workspace",
    ]);
  });

  it("mints the worker from the served bundle with the server's credential", async () => {
    stubServer([workerExtension]);
    await loadExtensionHostFlag();
    const host = makeHosts();

    const state = await host.rebootstrap();

    expect(state.running).toEqual(["worker"]);
    expect(minted).toHaveLength(1);
    const source = await minted[0].blob.text();
    expect(source).toContain(
      "http://localhost:3000/api/vscode/ext-host/extensionHostWorkerMain.js",
    );
    expect(source).toContain(
      "http://localhost:3000/api/vscode/ext-host/nls.messages.json",
    );
    expect(source).toContain(`Basic ${TOKEN}`);
  });

  it("keeps the browser worker when the server stops", async () => {
    const server = stubServer([workerExtension]);

    const stop = await startAppExtensionHosts({ pollMs: 5 });
    watchers.push(stop);
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual(["worker"]),
    );
    expect(minted).toHaveLength(1);

    const reads = statusReads(server);
    server.status = status({ state: "stopped", pid: null });
    // The polls keep reading the stopped server, and the session the page runs
    // keeps answering: no worker is ended and none is minted again.
    await vi.waitFor(() =>
      expect(statusReads(server)).toBeGreaterThan(reads + 1),
    );

    expect(appExtensionHosts().state().running).toEqual(["worker"]);
    expect(minted).toHaveLength(1);
  });

  it("ends the sessions and bootstraps again when the server restarts", async () => {
    const server = stubServer([workerExtension]);

    const stop = await startAppExtensionHosts({ pollMs: 5 });
    watchers.push(stop);
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual(["worker"]),
    );
    expect(minted).toHaveLength(1);

    const reads = statusReads(server);
    server.status = status({ state: "stopped", pid: null });
    await vi.waitFor(() =>
      expect(statusReads(server)).toBeGreaterThan(reads + 1),
    );

    // A re-sync restarts the server: a new process, the restart count reset.
    server.status = status({ pid: 5252 });
    await vi.waitFor(() => expect(minted).toHaveLength(2));
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual(["worker"]),
    );
  });

  it("asks again while the server answers no scan", async () => {
    const server = stubServer([workerExtension], { scanStatus: 503 });

    const stop = await startAppExtensionHosts({ pollMs: 5 });
    watchers.push(stop);
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().unavailable).toBe(
        "the VS Code server is not running",
      ),
    );
    const asked = server.urls.filter((url) =>
      url.endsWith("/api/vscode/scan-extensions"),
    ).length;

    server.scanStatus = 200;
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual(["worker"]),
    );
    expect(
      server.urls.filter((url) => url.endsWith("/api/vscode/scan-extensions"))
        .length,
    ).toBeGreaterThan(asked);
  });
});
