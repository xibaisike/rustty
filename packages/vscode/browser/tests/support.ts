import {
  type ClipboardPort,
  type CommandsPort,
  type EditorTabsPort,
  FileSystemError,
  type FileSystemPort,
  type NodeSocketLike,
  type OutputPort,
  PortChannel,
  type StatusBarPort,
  type StoragePort,
  type UriComponents,
  type WindowPort,
  type WorkerLike,
  type WorkspacePort,
} from "@ttyx/extension-host";
import {
  decodeUtf8,
  NAME_BY_NID,
  Rpc,
  type RpcChannel,
} from "@ttyx/vscode-protocol";
import { vi } from "vitest";

import { FakeEditorPort } from "../../../extension-host/tests/support/fake-editor-port.js";
import { FakeNodeRuntime } from "../../../extension-host/tests/support/fake-node.js";
import { FakeWorker } from "../../../extension-host/tests/support/fake-worker.js";

import type { ExtensionScan } from "../scan.js";
import type { ExtensionHostPorts, HostTransports } from "../session.js";

/** The authority every fixture is minted under. */
export const AUTHORITY = "ttyx";

/** The file root the stubbed server reports. */
export const FILE_ROOT = "/srv/root";

export const remoteUri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: AUTHORITY,
  path,
  query: "",
  fragment: "",
});

/** A description the worker kind hosts. */
export const workerExtension = {
  identifier: { value: "acme.ui", _lower: "acme.ui" },
  name: "ui",
  publisher: "acme",
  version: "1.0.0",
  extensionKind: ["ui"],
  browser: "./dist/browser.js",
  activationEvents: ["onStartupFinished"],
};

/** A description the node kind hosts. */
export const nodeExtension = {
  identifier: { value: "acme.workspace", _lower: "acme.workspace" },
  name: "workspace",
  publisher: "acme",
  version: "1.0.0",
  extensionKind: ["workspace"],
  main: "./out/extension.js",
  activationEvents: ["onStartupFinished"],
};

/** A description no kind can host. */
export const unhostedExtension = {
  identifier: { value: "acme.none", _lower: "acme.none" },
  name: "none",
  publisher: "acme",
  version: "1.0.0",
  extensionKind: ["ui"],
  activationEvents: [],
};

export const environment = {
  appRoot: remoteUri("/app"),
  globalStorageHome: remoteUri("/global"),
  workspaceStorageHome: remoteUri("/workspace"),
};

export const scanOf = (extensions: readonly unknown[]): ExtensionScan => ({
  authority: AUTHORITY,
  extensions,
});

/** What the server-side pipe announces before a node leg's own bytes. */
export interface PipeScanMessage {
  readonly authority: string;
  readonly environment: Record<string, unknown>;
  readonly extensions: readonly unknown[];
}

export const pipeScanOf = (
  extensions: readonly unknown[],
  overrides: Partial<PipeScanMessage> = {},
): PipeScanMessage => ({
  authority: AUTHORITY,
  environment,
  extensions,
  ...overrides,
});

/** One call the host made to its extension host. */
export interface RecordedCall {
  readonly service: string;
  readonly method: string;
  readonly args: unknown;
}

export interface AnsweringPeer {
  readonly calls: RecordedCall[];
  readonly rpc: Rpc;
}

/**
 * The extension-host side of a session: it records every call the host makes
 * and answers each one with nothing.
 */
export function answeringPeer(channel: RpcChannel): AnsweringPeer {
  const calls: RecordedCall[] = [];
  const rpc = new Rpc(channel, {
    dispatch: (nid, method, args) => {
      calls.push({ service: NAME_BY_NID[nid] ?? `nid ${nid}`, method, args });
      return undefined;
    },
  });
  return { calls, rpc };
}

export interface WorkerHarness {
  readonly worker: FakeWorker;
  readonly calls: RecordedCall[];
  readonly rpc: Rpc;
}

export function workerHarness(): WorkerHarness {
  const worker = new FakeWorker();
  const peer = answeringPeer(new PortChannel(worker.port, "test worker"));
  return { worker, calls: peer.calls, rpc: peer.rpc };
}

export interface NodeHarness {
  readonly runtime: FakeNodeRuntime;
  readonly calls: RecordedCall[];
}

/** A node leg whose far end is driven the way the server-side pipe drives it. */
export function nodeHarness(): NodeHarness {
  const runtime = new FakeNodeRuntime();
  const { calls } = answeringPeer(runtime.peer.wire);
  return { runtime, calls };
}

/** The socket a node harness serves, driven the way the pipe drives a leg. */
function serveNodeLeg(
  harness: NodeHarness,
  scan: PipeScanMessage,
): Promise<NodeSocketLike> {
  return new Promise<NodeSocketLike>((resolve) => {
    resolve(harness.runtime.socket);
    // The host attaches its listeners after the socket resolves, so the leg
    // only starts once that has happened.
    setTimeout(() => {
      harness.runtime.socket.open();
      harness.runtime.scan({ type: "ttyx/pipe-scan", ...scan });
      harness.runtime.ready();
      harness.runtime.initialized();
    }, 0);
  });
}

export interface TransportFactory {
  readonly transports: HostTransports;
  /** Every worker a session was started over, in the order they were minted. */
  readonly workers: WorkerHarness[];
  /** Every node leg a session was started over, in the order they were minted. */
  readonly nodes: NodeHarness[];
}

/** Mints one transport per session, keeping each one for the test to inspect. */
export function transportFactory(
  pipeScan: PipeScanMessage = pipeScanOf([]),
): TransportFactory {
  const workers: WorkerHarness[] = [];
  const nodes: NodeHarness[] = [];
  return {
    workers,
    nodes,
    transports: {
      worker: (): WorkerLike => {
        const harness = workerHarness();
        workers.push(harness);
        return harness.worker;
      },
      node: (): Promise<NodeSocketLike> => {
        const harness = nodeHarness();
        nodes.push(harness);
        return serveNodeLeg(harness, pipeScan);
      },
    },
  };
}

/** The parts of a host's initialization data the tests read. */
export interface HostInitData {
  readonly remote: { readonly authority: string };
  readonly environment: Record<string, unknown>;
  readonly extensions: {
    readonly allExtensions: readonly {
      identifier: { value: string };
      extensionLocation?: UriComponents;
    }[];
  };
  readonly workspace: {
    readonly folders: readonly { uri: UriComponents; name: string }[];
  };
  readonly logsLocation: UriComponents;
}

const hostInitData = (value: unknown): HostInitData => value as HostInitData;

/** The initialization data a worker bundle parsed out of its first frame. */
export const workerInitData = (harness: WorkerHarness): HostInitData =>
  hostInitData(harness.worker.initData);

/** The initialization data a node leg's far end received. */
export function nodeInitData(harness: NodeHarness): HostInitData {
  const frame = harness.runtime.frames[0];
  if (!frame) throw new Error("the node leg received no initialization data");
  return hostInitData(JSON.parse(decodeUtf8(frame)));
}

/** The identifiers of the extensions a host was initialized with. */
export const extensionIds = (initData: HostInitData): string[] =>
  initData.extensions.allExtensions.map(
    (extension) => extension.identifier.value,
  );

/** The paths the host was told its extensions live at. */
export const extensionLocations = (
  initData: HostInitData,
): (string | undefined)[] =>
  initData.extensions.allExtensions.map(
    (extension) => extension.extensionLocation?.path,
  );

export interface TestPorts {
  readonly ports: ExtensionHostPorts;
  readonly editor: FakeEditorPort;
  /** Every directory the hosts asked the file system to create. */
  readonly directories: string[];
}

export function testPorts(): TestPorts {
  const editor = new FakeEditorPort();
  const directories: string[] = [];
  const stored = new Map<string, unknown>();

  const fileSystem: FileSystemPort = {
    stat: async (path) => {
      if (path !== "" && !directories.includes(path))
        throw new FileSystemError("EntryNotFound", `${path} does not exist`);
      return { type: "directory", size: 0, ctime: 0, mtime: 0 };
    },
    readDirectory: async () => [],
    readFile: async () => new Uint8Array(),
    writeFile: async () => {},
    createDirectory: async (path) => {
      if (directories.includes(path))
        throw new FileSystemError("EntryExists", `${path} already exists`);
      directories.push(path);
    },
    delete: async () => {},
  };

  const clipboard: ClipboardPort = {
    readText: async () => "",
    writeText: async () => {},
  };

  const storage: StoragePort = {
    get: (shared, key) => stored.get(`${shared ? "shared" : "local"}:${key}`),
    set: (shared, key, value) => {
      stored.set(`${shared ? "shared" : "local"}:${key}`, value);
    },
  };

  const window: WindowPort = {
    showMessage: async () => undefined,
    showQuickPick: () => ({
      setItems: () => {},
      setError: () => {},
      result: Promise.resolve(undefined),
    }),
    showInput: async () => undefined,
  };

  const statusBar: StatusBarPort = {
    setEntry: () => {},
    disposeEntry: () => {},
  };

  const output: OutputPort = {
    createChannel: () => {},
    updateChannel: () => {},
    revealChannel: () => {},
    closeChannel: () => {},
    disposeChannel: () => {},
  };

  const editorTabs: EditorTabsPort = {
    state: () => [],
    onDidChange: () => () => {},
    closeTabs: () => false,
    closeGroups: () => false,
  };

  const commands: CommandsPort = {
    list: () => [],
    execute: async () => undefined,
  };

  const workspace: WorkspacePort = {
    checkExists: async () => false,
  };

  return {
    editor,
    directories,
    ports: {
      editor,
      editorTabs,
      fileSystem,
      clipboard,
      storage,
      window,
      statusBar,
      output,
      commands,
      workspace,
    },
  };
}

export interface StubServerOptions {
  readonly scan?: unknown;
  readonly scanStatus?: number;
  readonly scanBody?: unknown;
  readonly root?: string;
  readonly rootStatus?: number;
}

const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** Answers the scan route and the file-root route; every other URL 404s. */
export function stubServer({
  scan,
  scanStatus = 200,
  scanBody,
  root = FILE_ROOT,
  rootStatus = 200,
}: StubServerOptions = {}): ReturnType<typeof vi.fn> {
  const fetchMock = vi.fn(async (url: string) => {
    if (url.endsWith("/api/files/root")) {
      return rootStatus === 200
        ? jsonResponse({ path: root })
        : jsonResponse({ message: "the file root is unavailable" }, rootStatus);
    }
    if (!url.endsWith("/api/vscode/scan-extensions"))
      return jsonResponse({}, 404);
    return scanStatus === 200
      ? jsonResponse(scan)
      : jsonResponse(scanBody ?? { message: "the scan failed" }, scanStatus);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

export const SCAN_URL = "/api/vscode/scan-extensions";
export const FILE_ROOT_URL = "/api/files/root";

/** What the app answers an extension host about itself. */
export const application = {
  appName: "ttyx",
  appHost: "web",
  appLanguage: "en",
  appUriScheme: "vscode",
  version: "1.151.0",
};

export const browserUri = { basePath: "", origin: "https://ttyx.example" };

/** The calls a peer recorded for one method. */
export const callsOf = (
  calls: readonly RecordedCall[],
  method: string,
): RecordedCall[] => calls.filter((call) => call.method === method);
