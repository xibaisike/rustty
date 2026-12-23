import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { Notifier, RemoteUri } from "@ttyx/vscode-protocol";

import {
  activationEventsOf,
  asObject,
  ChannelClient,
  encodeUtf8,
  NID,
  Rpc,
  RpcTimeoutError,
  readU8,
  resolveHostKind,
  serialize,
} from "@ttyx/vscode-protocol";
import product from "../../product.json" with { type: "json" };
import type { OpenedWire } from "./connect.js";
import { handshake, openWire } from "./connect.js";
import type { Mirror } from "./documents.js";
import { createMirror } from "./documents.js";
import type { MainThread } from "./main-thread.js";
import { createMainThread } from "./main-thread.js";
import type { OutputChannels } from "./output-channels.js";
import {
  configurationModel,
  contributedDefaults,
  emptyConfigurationModel,
  readUserSettings,
} from "./settings.js";
import { authorityOf, remoteUri, trimTrailingSlash } from "./uri.js";

export interface SessionTimeouts {
  connect: number;
  handshake: number;
  ready: number;
  initialized: number;
  startup: number;
  provider: number;
}

const DEFAULT_TIMEOUTS: Readonly<SessionTimeouts> = Object.freeze({
  connect: 15000,
  handshake: 15000,
  ready: 60000,
  initialized: 30000,
  startup: 20000,
  provider: 25000,
});

const LOG_TAIL = 2000;

export interface Session {
  root: string;
  folderUri: RemoteUri;
  authority: string;
  mirror: Mirror;
  mainThread: MainThread;
  rpc: Rpc;
  closed: Promise<string>;
  dispose(): void;
}

export interface StartSessionOptions {
  root: string;
  runtime: { host: string; port: number };
  userDataDir: string;
  relayAddress: string;
  log?: (message: string) => void;
  notify?: Notifier;
  timeouts?: Partial<SessionTimeouts>;
}

interface EnvironmentData {
  logsPath?: string;
  appRoot?: string;
  globalStorageHome?: string;
  workspaceStorageHome?: string;
}

/**
 * The extension host writes a `file:` log address with its own file logger
 * and never reports a line of it; under any other scheme every logger reports
 * over the call protocol, where the relay mirrors it into an output channel.
 */
const LOG_SCHEME = "ttyx-log";

function logLocation(value: unknown): unknown {
  const record = value && typeof value === "object" ? (value as Record<string, unknown>) : null;
  return typeof record?.path === "string" ? { ...record, scheme: LOG_SCHEME } : value;
}

/** The id the extension host's own log channel registers under. */
const HOST_LOG_ID = "remoteexthost";

/** The last lines the extension host logged, for a startup failure's reason. */
function logTail(channels: OutputChannels | null): string {
  const content = channels?.contentOf(HOST_LOG_ID);
  return content ? content.slice(-LOG_TAIL) : "";
}

function extensionId(extension: unknown): unknown {
  const record = asObject(extension);
  const identifier = record?.identifier;
  if (typeof identifier === "string") return identifier;
  return asObject(identifier)?.value ?? record?.id;
}

/** The title each contributed view ships with, by view id. A tree view's
 * registration carries none, and the exthost only sends a title once the
 * extension sets one, so the manifest is where a view's first title lives. */
function contributedViews(extensions: unknown[]): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const extension of extensions) {
    const contributes = asObject(asObject(extension)?.contributes);
    const views = contributes?.views;
    if (!views || typeof views !== "object") continue;
    for (const location of Object.values(views)) {
      for (const view of Array.isArray(location) ? location : []) {
        const record = asObject(view);
        if (typeof record?.id === "string" && typeof record.name === "string")
          titles[record.id] = record.name;
      }
    }
  }
  return titles;
}

export async function startSession({
  root,
  runtime,
  userDataDir,
  relayAddress,
  log = () => {},
  notify = () => {},
  timeouts = {},
}: StartSessionOptions): Promise<Session> {
  const limits: SessionTimeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const folderPath = trimTrailingSlash(root);
  const authority = authorityOf(runtime.host, runtime.port);
  const folderUri = remoteUri(authority, folderPath);
  const workspaceId = createHash("sha256")
    .update(folderPath)
    .digest("hex")
    .slice(0, 32);
  const workspaceName = basename(folderPath) || folderPath;

  const management = await openWire({
    host: runtime.host,
    port: runtime.port,
    label: "management",
    timeoutMs: limits.connect,
  });
  let exthost: OpenedWire | null = null;
  let outputChannels: OutputChannels | null = null;
  try {
    const answer = await handshake(
      management.wire,
      1,
      undefined,
      limits.handshake,
    );
    if (answer?.type !== "ok")
      throw new Error(
        `the VS Code server refused the management connection: ${JSON.stringify(answer)}`,
      );
    const channel = new ChannelClient(management.wire, "management");
    management.wire.send(
      serialize({ clientId: "renderer", remoteAuthority: authority }),
    );
    await channel.initialized;
    const environment = await channel.call<EnvironmentData>(
      "remoteextensionsenvironment",
      "getEnvironmentData",
      { remoteAuthority: authority },
      limits.startup,
    );
    await channel.call(
      "remoteExtensionsScanner",
      "whenExtensionsReady",
      undefined,
      limits.startup,
    );
    const scanned = await channel.call(
      "remoteExtensionsScanner",
      "scanExtensions",
      ["en", undefined, undefined, undefined, undefined],
      limits.startup,
    );
    if (!environment)
      throw new Error("the VS Code server returned no environment data");
    const allExtensions = Array.isArray(scanned) ? scanned : [];
    // The relay's host is a node extension host, so an extension the browser
    // kind hosts is left to ttyx's app and activates in one host only.
    const hostedExtensions = allExtensions.filter((extension) => {
      const resolved = resolveHostKind(extension);
      return !resolved.hosted || resolved.kind === "node";
    });

    exthost = await openWire({
      host: runtime.host,
      port: runtime.port,
      label: "extensionHost",
      timeoutMs: limits.connect,
    });
    const exthostWire = exthost.wire;
    const managementWire = management.wire;
    await handshake(
      exthostWire,
      2,
      {
        language: "en",
        env: { ...process.env, TTYX_LSP_FACADE: relayAddress },
      },
      limits.handshake,
    );
    const ready = await exthostWire.next("regular", limits.ready);
    if (ready.length !== 1 || readU8(ready, 0) !== 2)
      throw new Error("the extension host did not report readiness");

    const activationEvents: Record<string, unknown> = {};
    const myExtensions: unknown[] = [];
    for (const extension of hostedExtensions) {
      const id = extensionId(extension);
      if (!id) continue;
      activationEvents[String(id).toLowerCase()] =
        activationEventsOf(extension);
      myExtensions.push(id);
    }
    const initData = {
      autoStart: true,
      version: "1.151.0",
      quality: "stable",
      uiKind: 1,
      logLevel: 3,
      loggers: [],
      logsLocation: logLocation(environment.logsPath),
      consoleForward: { includeStack: false, logNative: false },
      remote: { authority, isRemote: true, connectionData: null },
      telemetryInfo: {
        devDeviceId: "ttyx",
        firstSessionDate: new Date().toISOString(),
        machineId: "ttyx-relay",
        sessionId: "ttyx-relay-session",
        sqmId: "ttyx-relay",
      },
      environment: {
        appHost: "desktop",
        appLanguage: "en",
        appName: product.applicationName,
        appRoot: environment.appRoot,
        appUriScheme: "vscode",
        globalStorageHome: environment.globalStorageHome,
        workspaceStorageHome: environment.workspaceStorageHome,
        isExtensionTelemetryLoggingOnly: false,
        useHostProxy: false,
      },
      extensions: {
        activationEvents,
        allExtensions: hostedExtensions,
        myExtensions,
      },
      workspace: {
        id: workspaceId,
        name: workspaceName,
        transient: false,
        configuration: null,
        isUntitled: false,
      },
    };
    exthostWire.send(encodeUtf8(JSON.stringify(initData)));
    const initialized = await exthostWire.next("regular", limits.initialized);
    if (initialized.length !== 1 || readU8(initialized, 0) !== 1)
      throw new Error("the extension host did not finish initialization");

    let mainThread: MainThread | null = null;
    const rpc = new Rpc(exthostWire, {
      dispatch: (nid, method, args) =>
        mainThread ? mainThread.dispatch(nid, method, args) : undefined,
    });
    const mirror = createMirror({
      rpc,
      authority,
      timeoutMs: limits.startup,
      log,
    });
    mainThread = createMainThread({
      rpc,
      mirror,
      authority,
      root: folderPath,
      timeoutMs: limits.provider,
      log,
      notify,
      contributedViews: contributedViews(allExtensions),
    });
    outputChannels = mainThread.outputChannels;

    const { settings } = await readUserSettings(userDataDir, log);
    const empty = emptyConfigurationModel();
    await rpc.call(
      NID.ExtHostConfiguration,
      "$initializeConfiguration",
      [
        {
          defaults: configurationModel(contributedDefaults(allExtensions)),
          policy: empty,
          application: empty,
          userLocal: empty,
          userRemote: configurationModel(settings),
          workspace: empty,
          folders: [[folderUri, empty]],
          configurationScopes: [],
        },
      ],
      { timeoutMs: limits.startup },
    );
    await rpc.call(
      NID.ExtHostWorkspace,
      "$initializeWorkspace",
      [
        {
          id: workspaceId,
          name: workspaceName,
          transient: false,
          configuration: null,
          isUntitled: false,
          folders: [{ uri: folderUri, name: workspaceName, index: 0 }],
        },
        true,
      ],
      { timeoutMs: limits.startup },
    );

    let resolveClosed!: (reason: string) => void;
    const closed = new Promise<string>((resolve) => {
      resolveClosed = resolve;
    });
    managementWire.onClose(() =>
      resolveClosed("the VS Code server closed the management connection"),
    );
    exthostWire.onClose(() =>
      resolveClosed("the extension host connection closed"),
    );

    return {
      root: folderPath,
      folderUri,
      authority,
      mirror,
      mainThread,
      rpc,
      closed,
      dispose() {
        exthostWire.sendDisconnect();
        managementWire.sendDisconnect();
        exthostWire.dispose();
        managementWire.dispose();
      },
    };
  } catch (error) {
    exthost?.wire.dispose();
    management.wire.dispose();
    if (error instanceof RpcTimeoutError && error.acknowledged === false) {
      const tail = logTail(outputChannels);
      throw new RpcTimeoutError(
        `${error.message}${tail ? `\n${tail}` : ""}`,
        false,
        error.method,
      );
    }
    throw error;
  }
}
