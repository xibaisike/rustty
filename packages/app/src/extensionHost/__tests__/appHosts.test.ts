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
import type { VscodeStatus } from "../../utils/vscodeApi";
import {
  type AppExtensionHosts,
  type AppExtensionHostDeps,
  __resetAppExtensionHostsForTests,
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
    ...overrides,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      stub.urls.push(url);
      if (url.endsWith("/api/vscode/status")) return json(stub.status);
      if (url.endsWith("/token")) return json({ token: TOKEN });
      if (url.endsWith("/api/files/root")) return json({ path: stub.root });
      if (url.endsWith("/api/vscode/scan-extensions")) {
        return stub.scanStatus === 200
          ? json(scanOf(extensions))
          : json({ message: "the VS Code server is not running" }, stub.scanStatus);
      }
      if (url.includes("/api/files/mkdir")) {
        const path = new URL(url, "http://localhost:3000").searchParams.get("path");
        return json({ path: path ?? "" });
      }
      return json({}, 404);
    }),
  );
  return stub;
}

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
    const factory = transportFactory(pipeScanOf([workerExtension, nodeExtension]));
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.scan?.extensions).toHaveLength(2);
    expect(state.running).toEqual([]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
    expect(server.urls.some((url) => url.endsWith("/api/files/root"))).toBe(false);
  });

  it("hosts both kinds over ttyx's ports and its configured file root", async () => {
    const server = stubServer([workerExtension, nodeExtension]);
    await loadExtensionHostFlag();
    const factory = transportFactory(pipeScanOf([workerExtension, nodeExtension]));
    const host = makeHosts({ transports: factory.transports });

    const state = await host.rebootstrap();

    expect(state.running).toEqual(["worker", "node"]);
    expect(state.failures).toEqual([]);
    expect(extensionIds(workerInitData(factory.workers[0]))).toEqual(["acme.ui"]);
    const node = nodeInitData(factory.nodes[0]);
    expect(extensionIds(node)).toEqual(["acme.workspace"]);
    expect(node.remote.authority).toBe("ttyx");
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
    expect(node.logsLocation.path).toBe(`${FILE_ROOT}/.ttyx/extension-host`);
    // The logs directory was created through ttyx's own file API.
    expect(
      server.urls.some((url) =>
        url.includes("/api/files/mkdir?path=.ttyx%2Fextension-host"),
      ),
    ).toBe(true);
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
    expect(source).toContain(`Basic ${TOKEN}`);
  });

  it("ends the sessions when the server stops and bootstraps a new one", async () => {
    const server = stubServer([workerExtension]);

    const stop = await startAppExtensionHosts({ pollMs: 5 });
    watchers.push(stop);
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual(["worker"]),
    );
    expect(minted).toHaveLength(1);

    server.status = status({ state: "stopped", pid: null });
    await vi.waitFor(() =>
      expect(appExtensionHosts().state().running).toEqual([]),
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