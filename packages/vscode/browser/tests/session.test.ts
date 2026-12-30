import { ConfigurationStore, type HostKind } from "@ttyx/extension-host";
import { NID } from "@ttyx/vscode-protocol";
import { afterEach, describe, expect, it, vi } from "vitest";

import { authorFolders } from "../folders.js";
import {
  type HostSessionHandle,
  type ScanMismatch,
  startHostSession,
} from "../session.js";
import {
  AUTHORITY,
  application,
  browserUri,
  callsOf,
  extensionIds,
  extensionLocations,
  FILE_ROOT,
  nodeExtension,
  nodeInitData,
  pipeScanOf,
  remoteUri,
  scanOf,
  type TestPorts,
  type TransportFactory,
  testPorts,
  transportFactory,
  workerExtension,
  workerInitData,
} from "./support.js";

const folders = authorFolders(AUTHORITY, [{ path: FILE_ROOT }]);
const scan = scanOf([workerExtension, nodeExtension]);

/** The roots the server reported, which the scan's locations are marked by. */
const roots = {
  extensionsRoot: "/srv/extensions",
  builtinRoot: "/srv/package/extensions",
};

const started: HostSessionHandle[] = [];

afterEach(() => {
  for (const handle of started.splice(0)) {
    handle.session.end();
    handle.dispose();
  }
});

interface StartOptions {
  readonly kind: HostKind;
  readonly extensions: readonly unknown[];
  readonly ports: TestPorts;
  readonly factory: TransportFactory;
  readonly onMismatch?: (mismatch: ScanMismatch) => void;
  readonly log?: (message: string) => void;
}

async function start({
  kind,
  extensions,
  ports,
  factory,
  onMismatch,
  log,
}: StartOptions): Promise<HostSessionHandle> {
  const handle = await startHostSession({
    kind,
    extensions,
    scan,
    roots,
    folders,
    ports: ports.ports,
    configuration: new ConfigurationStore({ hasWorkspace: true }),
    browserUri,
    application,
    transports: factory.transports,
    onMismatch,
    log,
  });
  started.push(handle);
  return handle;
}

const documentUri = remoteUri(`${FILE_ROOT}/src/index.ts`);

function openDocument(ports: TestPorts): void {
  ports.editor.addDocument({
    uri: documentUri,
    text: "one\ntwo",
    versionId: 1,
  });
  ports.editor.addEditor("editor-1", documentUri);
  ports.editor.activeEditorId = "editor-1";
}

describe("a host session", () => {
  it("initializes each kind with only its own partition", async () => {
    const ports = testPorts();
    const factory = transportFactory(
      pipeScanOf([workerExtension, nodeExtension]),
    );

    await start({
      kind: "worker",
      extensions: [workerExtension],
      ports,
      factory,
    });
    await start({
      kind: "node",
      extensions: [nodeExtension],
      ports,
      factory,
    });

    expect(extensionIds(workerInitData(factory.workers[0]))).toEqual([
      "acme.ui",
    ]);
    expect(extensionIds(nodeInitData(factory.nodes[0]))).toEqual([
      "acme.workspace",
    ]);
  });

  it("initializes every kind from the scan's authority", async () => {
    const ports = testPorts();
    const factory = transportFactory();

    await start({
      kind: "worker",
      extensions: [workerExtension],
      ports,
      factory,
    });

    const initData = workerInitData(factory.workers[0]);
    expect(initData.remote.authority).toBe(AUTHORITY);
    expect(initData.environment).toMatchObject({
      appName: application.appName,
      appHost: application.appHost,
      appLanguage: application.appLanguage,
      appUriScheme: application.appUriScheme,
    });
    expect(initData.environment.appRoot).toBeUndefined();
    expect(initData.environment.workspaceStorageHome).toEqual(
      remoteUri(`${FILE_ROOT}/.ttyx/extension-host/workspace-storage`),
    );
    expect(initData.environment.globalStorageHome).toEqual(
      remoteUri(`${FILE_ROOT}/.ttyx/extension-host/global-storage`),
    );
    expect(initData.workspace.folders).toEqual([
      { uri: remoteUri(FILE_ROOT), name: "root", index: 0 },
    ]);
    expect(initData.logsLocation).toEqual(
      remoteUri(`${FILE_ROOT}/.ttyx/extension-host`),
    );
  });

  it("makes the logs directory once for hosts that share the file system", async () => {
    const ports = testPorts();
    const factory = transportFactory();

    await start({
      kind: "worker",
      extensions: [workerExtension],
      ports,
      factory,
    });
    await start({ kind: "node", extensions: [nodeExtension], ports, factory });

    expect(ports.directories).toEqual([".ttyx/extension-host"]);
  });

  it("announces the editor's documents to every host", async () => {
    const ports = testPorts();
    openDocument(ports);
    const factory = transportFactory();

    await start({
      kind: "worker",
      extensions: [workerExtension],
      ports,
      factory,
    });
    await start({ kind: "node", extensions: [nodeExtension], ports, factory });

    for (const calls of [factory.workers[0].calls, factory.nodes[0].calls]) {
      await vi.waitFor(() =>
        expect(callsOf(calls, "$acceptDocumentsAndEditorsDelta")).toHaveLength(
          1,
        ),
      );
    }
  });

  it("reports a document change to both mirrors", async () => {
    const ports = testPorts();
    openDocument(ports);
    const factory = transportFactory();

    await start({
      kind: "worker",
      extensions: [workerExtension],
      ports,
      factory,
    });
    await start({ kind: "node", extensions: [nodeExtension], ports, factory });

    ports.editor.userEdit(documentUri, {
      range: {
        startLineNumber: 1,
        startColumn: 1,
        endLineNumber: 1,
        endColumn: 1,
      },
      rangeOffset: 0,
      rangeLength: 0,
      text: "zero\n",
    });

    for (const calls of [factory.workers[0].calls, factory.nodes[0].calls]) {
      await vi.waitFor(() =>
        expect(callsOf(calls, "$acceptModelChanged")).toHaveLength(1),
      );
    }
  });

  it("records what a node session's pipe announced differently", async () => {
    const ports = testPorts();
    const mismatches: ScanMismatch[] = [];
    const factory = transportFactory(
      pipeScanOf([nodeExtension], { authority: "elsewhere" }),
    );

    await start({
      kind: "node",
      extensions: [nodeExtension],
      ports,
      factory,
      onMismatch: (mismatch) => mismatches.push(mismatch),
    });

    expect(mismatches).toEqual([
      { field: "authority", fetched: AUTHORITY, announced: "elsewhere" },
    ]);
  });

  it("keeps the fetched scan when a node session's pipe disagrees", async () => {
    const ports = testPorts();
    const factory = transportFactory(
      pipeScanOf([nodeExtension], {
        authority: "elsewhere",
        environment: { appRoot: remoteUri("/elsewhere") },
      }),
    );

    await start({ kind: "node", extensions: [nodeExtension], ports, factory });

    const initData = nodeInitData(factory.nodes[0]);
    expect(initData.remote.authority).toBe(AUTHORITY);
  });

  it("records nothing when the pipe announces what the scan fetched", async () => {
    const ports = testPorts();
    const mismatches: ScanMismatch[] = [];
    const factory = transportFactory(pipeScanOf([nodeExtension]));

    await start({
      kind: "node",
      extensions: [nodeExtension],
      ports,
      factory,
      onMismatch: (mismatch) => mismatches.push(mismatch),
    });

    expect(mismatches).toEqual([]);
  });

  it("gives the node kind the paths its extensions live at", async () => {
    const ports = testPorts();
    const factory = transportFactory();
    const rooted = {
      ...nodeExtension,
      extensionLocation: remoteUri("$GLOBAL/acme.workspace-1.0.0"),
    };

    await start({ kind: "node", extensions: [rooted], ports, factory });
    await start({ kind: "worker", extensions: [rooted], ports, factory });

    expect(extensionLocations(nodeInitData(factory.nodes[0]))).toEqual([
      "/srv/extensions/acme.workspace-1.0.0",
    ]);
    expect(extensionLocations(workerInitData(factory.workers[0]))).toEqual([
      "/$GLOBAL/acme.workspace-1.0.0",
    ]);
  });

  it("leaves a location no root names as the scan reported it", async () => {
    const ports = testPorts();
    const factory = transportFactory();
    const elsewhere = {
      ...nodeExtension,
      extensionLocation: remoteUri("/elsewhere/acme.workspace-1.0.0"),
    };

    await start({ kind: "node", extensions: [elsewhere], ports, factory });

    expect(extensionLocations(nodeInitData(factory.nodes[0]))).toEqual([
      "/elsewhere/acme.workspace-1.0.0",
    ]);
  });

  it("logs what the extension host reported as an unexpected error", async () => {
    const ports = testPorts();
    const factory = transportFactory();
    const log: string[] = [];

    await start({
      kind: "worker",
      extensions: [workerExtension],
      ports,
      factory,
      log: (message) => log.push(message),
    });

    await factory.workers[0].rpc.call(
      NID.MainThreadErrors,
      "$onUnexpectedError",
      [
        {
          $isError: true,
          name: "Error",
          message: "boom",
          stack: "Error: boom\n    at worker.js:1:1",
        },
      ],
    );

    expect(log).toContain(
      "unexpected error in MainThreadErrors.$onUnexpectedError: boom",
    );
  });
});
