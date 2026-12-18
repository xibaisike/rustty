import { ConfigurationStore, type WorkspaceFolder } from "@ttyx/extension-host";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createExtensionHostBootstrap,
  type ExtensionHostBootstrap,
  type ExtensionHostBootstrapOptions,
} from "../bootstrap.js";
import type { ExtensionHostPorts, HostTransports } from "../session.js";
import {
  application,
  browserUri,
  callsOf,
  extensionIds,
  FILE_ROOT,
  FILE_ROOT_URL,
  nodeExtension,
  nodeInitData,
  type PipeScanMessage,
  pipeScanOf,
  remoteUri,
  SCAN_URL,
  scanOf,
  stubServer,
  type TestPorts,
  type TransportFactory,
  testPorts,
  transportFactory,
  unhostedExtension,
  workerExtension,
  workerInitData,
} from "./support.js";

/** The roots the server reported, which the scan's locations are marked by. */
const roots = {
  extensionsRoot: "/srv/extensions",
  builtinRoot: "/srv/package/extensions",
};

interface HarnessOptions {
  readonly extensions: readonly unknown[];
  readonly pipeScan?: PipeScanMessage;
  readonly scanStatus?: number;
  readonly scanBody?: unknown;
  readonly root?: string;
  readonly rootStatus?: number;
  readonly transports?: HostTransports;
  readonly selectHosted?: ExtensionHostBootstrapOptions["selectHosted"];
}

interface MintedConfiguration {
  readonly folders: readonly WorkspaceFolder[];
  disposed: boolean;
}

interface Harness {
  readonly bootstrap: ExtensionHostBootstrap;
  readonly factory: TransportFactory;
  readonly ports: TestPorts;
  readonly log: string[];
  /** The folders every `createPorts` call was handed. */
  readonly served: (readonly WorkspaceFolder[])[];
  /** Every configuration minted, in order, with whether it was released. */
  readonly configurations: MintedConfiguration[];
  setEnabled(enabled: boolean): void;
}

const bootstraps: ExtensionHostBootstrap[] = [];

afterEach(() => {
  for (const bootstrap of bootstraps.splice(0)) bootstrap.end("the test ended");
  vi.unstubAllGlobals();
});

function harness({
  extensions,
  pipeScan,
  scanStatus = 200,
  scanBody,
  root = FILE_ROOT,
  rootStatus = 200,
  transports,
  selectHosted,
}: HarnessOptions): Harness {
  const ports = testPorts();
  const factory = transportFactory(pipeScan ?? pipeScanOf(extensions));
  const log: string[] = [];
  const served: (readonly WorkspaceFolder[])[] = [];
  const configurations: MintedConfiguration[] = [];
  let enabled = true;
  stubServer({
    scan: scanOf(extensions),
    scanStatus,
    scanBody,
    root,
    rootStatus,
  });
  const bootstrap = createExtensionHostBootstrap({
    isEnabled: () => enabled,
    scanUrl: SCAN_URL,
    fileRootUrl: FILE_ROOT_URL,
    transports: transports ?? factory.transports,
    createPorts: (folders): ExtensionHostPorts => {
      served.push(folders);
      return ports.ports;
    },
    createConfiguration: ({ folders }) => {
      const minted: MintedConfiguration = { folders, disposed: false };
      configurations.push(minted);
      return {
        store: new ConfigurationStore({ hasWorkspace: true }),
        dispose: () => {
          minted.disposed = true;
        },
      };
    },
    browserUri,
    selectHosted,
    roots,
    application,
    log: (message) => log.push(message),
  });
  bootstraps.push(bootstrap);
  return {
    bootstrap,
    factory,
    ports,
    log,
    served,
    configurations,
    setEnabled: (value) => {
      enabled = value;
    },
  };
}

const inside = remoteUri(`${FILE_ROOT}/src/index.ts`);
const outside = remoteUri("/etc/passwd");

function edit() {
  return {
    range: {
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1,
    },
    rangeOffset: 0,
    rangeLength: 0,
    text: "zero\n",
  };
}

describe("the extension host bootstrap", () => {
  it("starts one session per kind that has extensions", async () => {
    const { bootstrap, factory } = harness({
      extensions: [workerExtension, nodeExtension, unhostedExtension],
    });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual(["worker", "node"]);
    expect(state.unavailable).toBeNull();
    expect(state.failures).toEqual([]);
    expect(state.partition?.unhosted).toHaveLength(1);
    expect(extensionIds(workerInitData(factory.workers[0]))).toEqual([
      "acme.ui",
    ]);
    expect(extensionIds(nodeInitData(factory.nodes[0]))).toEqual([
      "acme.workspace",
    ]);
  });

  it("starts nothing for a kind with no extension", async () => {
    const { bootstrap, factory } = harness({ extensions: [workerExtension] });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual(["worker"]);
    expect(factory.nodes).toHaveLength(0);
  });

  it("starts only the kinds the caller's selection names", async () => {
    const { bootstrap, factory } = harness({
      extensions: [workerExtension, nodeExtension],
      selectHosted: (scan) => ({ worker: scan.extensions }),
    });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual(["worker"]);
    expect(factory.nodes).toHaveLength(0);
    expect(extensionIds(workerInitData(factory.workers[0]))).toEqual([
      "acme.ui",
      "acme.workspace",
    ]);
    // The partition still describes every installed extension.
    expect(state.partition?.node).toEqual([nodeExtension]);
  });

  it("starts nothing when the caller's selection hosts no kind", async () => {
    const { bootstrap, factory } = harness({
      extensions: [workerExtension, nodeExtension],
      selectHosted: () => ({}),
    });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual([]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
  });

  it("hosts and reports only the operator-installed extensions", async () => {
    const builtin = { ...workerExtension, isBuiltin: true };
    const { bootstrap, factory } = harness({
      extensions: [builtin, workerExtension, nodeExtension],
    });

    const state = await bootstrap.bootstrap();

    expect(state.scan?.extensions).toEqual([workerExtension, nodeExtension]);
    expect(state.partition?.worker).toEqual([workerExtension]);
    expect(extensionIds(workerInitData(factory.workers[0]))).toEqual([
      "acme.ui",
    ]);
    expect(extensionIds(nodeInitData(factory.nodes[0]))).toEqual([
      "acme.workspace",
    ]);
  });

  it("starts nothing when no extension resolves to a kind", async () => {
    const { bootstrap, factory } = harness({
      extensions: [unhostedExtension],
    });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual([]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
    expect(state.partition?.unhosted).toHaveLength(1);
  });

  it("scans for the dialog while the opt-in is off, and starts nothing", async () => {
    const { bootstrap, factory, setEnabled } = harness({
      extensions: [workerExtension, nodeExtension],
    });
    setEnabled(false);

    const state = await bootstrap.bootstrap();

    expect(state.scan?.extensions).toHaveLength(2);
    expect(state.partition?.worker).toEqual([workerExtension]);
    expect(state.partition?.node).toEqual([nodeExtension]);
    expect(state.running).toEqual([]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
  });

  it("authors the folder from ttyx's file root, with its real path", async () => {
    const { bootstrap, served, factory } = harness({
      extensions: [workerExtension],
      root: "/srv/workspace/project",
    });

    await bootstrap.bootstrap();

    expect(served).toEqual([
      [{ uri: remoteUri("/srv/workspace/project"), name: "project", index: 0 }],
    ]);
    expect(workerInitData(factory.workers[0]).workspace.folders).toEqual([
      { uri: remoteUri("/srv/workspace/project"), name: "project", index: 0 },
    ]);
  });

  it("mints the configuration for the served folders and releases it on end", async () => {
    const { bootstrap, served, configurations } = harness({
      extensions: [workerExtension, nodeExtension],
    });

    await bootstrap.bootstrap();

    expect(configurations).toHaveLength(1);
    expect(configurations[0].folders).toEqual(served[0]);
    expect(configurations[0].disposed).toBe(false);

    await bootstrap.bootstrap();

    expect(configurations).toHaveLength(2);
    expect(configurations[0].disposed).toBe(true);

    bootstrap.end("the VS Code server stopped");

    expect(configurations[1].disposed).toBe(true);
  });

  it("mints no configuration while the opt-in is off", async () => {
    const { bootstrap, configurations, setEnabled } = harness({
      extensions: [workerExtension],
    });
    setEnabled(false);

    await bootstrap.bootstrap();

    expect(configurations).toHaveLength(0);
  });

  it("never announces a document outside the folder the host serves", async () => {
    const { bootstrap, ports, factory } = harness({
      extensions: [workerExtension],
    });
    ports.editor.addDocument({ uri: inside, text: "one", versionId: 1 });
    ports.editor.addDocument({ uri: outside, text: "root:x", versionId: 1 });
    ports.editor.addEditor("editor-1", inside);
    ports.editor.addEditor("editor-2", outside);
    ports.editor.activeEditorId = "editor-2";

    await bootstrap.bootstrap();

    const calls = factory.workers[0].calls;
    await vi.waitFor(() =>
      expect(callsOf(calls, "$acceptDocumentsAndEditorsDelta")).toHaveLength(1),
    );
    const [delta] = callsOf(calls, "$acceptDocumentsAndEditorsDelta")[0]
      .args as [Record<string, unknown>];
    const added = delta.addedDocuments as { uri: { path: string } }[];
    expect(added.map((document) => document.uri.path)).toEqual([inside.path]);
    expect(
      (delta.addedEditors as { documentUri: { path: string } }[]).map(
        (editor) => editor.documentUri.path,
      ),
    ).toEqual([inside.path]);
    // The active editor was filtered away, so no editor is announced as active.
    expect(delta.newActiveEditor).toBeUndefined();
  });

  it("never reports a change to a document outside that folder", async () => {
    const { bootstrap, ports, factory } = harness({
      extensions: [workerExtension],
    });
    ports.editor.addDocument({ uri: inside, text: "one", versionId: 1 });
    ports.editor.addDocument({ uri: outside, text: "root:x", versionId: 1 });
    ports.editor.addEditor("editor-1", inside);
    ports.editor.addEditor("editor-2", outside);

    await bootstrap.bootstrap();
    const calls = factory.workers[0].calls;
    await vi.waitFor(() =>
      expect(callsOf(calls, "$acceptDocumentsAndEditorsDelta")).toHaveLength(1),
    );

    ports.editor.userEdit(outside, edit());
    ports.editor.userEdit(inside, edit());

    await vi.waitFor(() =>
      expect(callsOf(calls, "$acceptModelChanged")).toHaveLength(1),
    );
    const [uri] = callsOf(calls, "$acceptModelChanged")[0].args as [
      { path: string },
    ];
    expect(uri.path).toBe(inside.path);
  });

  it("ends every session when the opt-in is turned off", async () => {
    const { bootstrap, factory, setEnabled } = harness({
      extensions: [workerExtension, nodeExtension],
    });
    await bootstrap.bootstrap();

    setEnabled(false);
    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual([]);
    await vi.waitFor(() =>
      expect(factory.workers[0].worker.terminated).toBe(true),
    );
    expect(factory.nodes[0].runtime.peer.wire.closed).toBe(true);
  });

  it("ends every session when the server stops", async () => {
    const { bootstrap, factory } = harness({
      extensions: [workerExtension, nodeExtension],
    });
    await bootstrap.bootstrap();

    bootstrap.end("the VS Code server stopped");

    expect(bootstrap.state().running).toEqual([]);
    await vi.waitFor(() =>
      expect(factory.workers[0].worker.terminated).toBe(true),
    );
    expect(factory.nodes[0].runtime.peer.wire.closed).toBe(true);
  });

  it("ends every session when the scan fails", async () => {
    const { bootstrap, factory } = harness({
      extensions: [workerExtension, nodeExtension],
    });
    await bootstrap.bootstrap();

    stubServer({
      scanStatus: 503,
      scanBody: { message: "the VS Code server is not running" },
    });
    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual([]);
    expect(state.scan).toBeNull();
    expect(state.partition).toBeNull();
    expect(state.unavailable).toBe("the VS Code server is not running");
    await vi.waitFor(() =>
      expect(factory.workers[0].worker.terminated).toBe(true),
    );
  });

  it("bootstraps again after a re-sync", async () => {
    const { bootstrap, factory } = harness({ extensions: [workerExtension] });
    await bootstrap.bootstrap();

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual(["worker"]);
    expect(factory.workers).toHaveLength(2);
    await vi.waitFor(() =>
      expect(factory.workers[0].worker.terminated).toBe(true),
    );
  });

  it("refuses every kind when the file root cannot be read", async () => {
    const { bootstrap, factory } = harness({
      extensions: [workerExtension, nodeExtension],
      rootStatus: 503,
    });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual([]);
    expect(state.failures).toEqual([
      { kind: "worker", reason: "the file root is unavailable" },
      { kind: "node", reason: "the file root is unavailable" },
    ]);
    expect(factory.workers).toHaveLength(0);
    expect(factory.nodes).toHaveLength(0);
  });

  it("takes only the failing kind down", async () => {
    const factory = transportFactory(pipeScanOf([nodeExtension]));
    const { bootstrap } = harness({
      extensions: [workerExtension, nodeExtension],
      transports: {
        worker: () => {
          throw new Error("the worker bundle could not be created");
        },
        node: factory.transports.node,
      },
    });

    const state = await bootstrap.bootstrap();

    expect(state.running).toEqual(["node"]);
    expect(state.failures).toEqual([
      { kind: "worker", reason: "the worker bundle could not be created" },
    ]);
  });

  it("leaves the other kind working when one session ends", async () => {
    const { bootstrap, factory, ports } = harness({
      extensions: [workerExtension, nodeExtension],
    });
    ports.editor.addDocument({ uri: inside, text: "one", versionId: 1 });
    ports.editor.addEditor("editor-1", inside);
    await bootstrap.bootstrap();

    factory.workers[0].worker.fail("the bundle crashed");

    await vi.waitFor(() => expect(bootstrap.state().running).toEqual(["node"]));
    ports.editor.userEdit(inside, edit());
    await vi.waitFor(() =>
      expect(
        callsOf(factory.nodes[0].calls, "$acceptModelChanged"),
      ).toHaveLength(1),
    );
  });
});

const press = (key: string) => ({
  key,
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
});

/** An extension description that contributes one keybinding. */
const keybindingExtension = (
  base: Record<string, unknown>,
  command: string,
  key: string,
): Record<string, unknown> => ({
  ...base,
  contributes: { keybindings: [{ command, key }] },
});

describe("the keys the bootstrap's sessions take", () => {
  it("has a keyboard only while a session runs", async () => {
    const { bootstrap } = harness({ extensions: [workerExtension] });

    expect(bootstrap.keyboard()).toBeNull();
    await bootstrap.bootstrap();
    expect(bootstrap.keyboard()).not.toBeNull();
    bootstrap.end("the test ended");
    expect(bootstrap.keyboard()).toBeNull();
  });

  it("resolves a key through the first session whose keybindings take it", async () => {
    const { bootstrap } = harness({
      extensions: [
        keybindingExtension(workerExtension, "acme.ui.j", "j"),
        keybindingExtension(nodeExtension, "acme.workspace.j", "j"),
        keybindingExtension(nodeExtension, "acme.workspace.k", "k"),
      ],
    });
    await bootstrap.bootstrap();
    const keyboard = bootstrap.keyboard();
    if (!keyboard) throw new Error("no session runs");

    expect(keyboard.resolve(press("j"), {})).toMatchObject({
      kind: "command",
      command: "acme.ui.j",
    });
    expect(keyboard.resolve(press("k"), {})).toMatchObject({
      kind: "command",
      command: "acme.workspace.k",
    });
    expect(keyboard.resolve(press("l"), {})).toBeNull();
  });

  it("runs a command in a live session", async () => {
    const { bootstrap } = harness({ extensions: [workerExtension] });
    await bootstrap.bootstrap();
    const keyboard = bootstrap.keyboard();
    if (!keyboard) throw new Error("no session runs");

    await expect(keyboard.execute("acme.ui.none")).rejects.toThrow(
      /not implemented by the ttyx extension host/,
    );
  });
});
