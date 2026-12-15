import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";

import { ChannelClient, serialize } from "./channel.js";
import { handshake, openWire } from "./connect.js";
import { createMirror } from "./documents.js";
import { createMainThread } from "./main-thread.js";
import { NID } from "./nids.js";
import { Rpc } from "./rpc.js";
import {
  configurationModel,
  contributedDefaults,
  emptyConfigurationModel,
  readUserSettings,
} from "./settings.js";
import { authorityOf, remoteUri, trimTrailingSlash } from "./uri.js";

const require = createRequire(import.meta.url);
const product = require("../../product.json");
const manifest = require("../../runtime-manifest.json");

const DEFAULT_TIMEOUTS = Object.freeze({
  connect: 15000,
  handshake: 15000,
  ready: 60000,
  initialized: 30000,
  startup: 20000,
  provider: 25000,
});

const LOG_TAIL = 2000;

async function logTail(logsPath) {
  if (!logsPath) return "";
  try {
    const text = await readFile(join(logsPath, "remoteexthost.log"), "utf8");
    return text.slice(-LOG_TAIL);
  } catch {
    return "";
  }
}

function extensionId(extension) {
  const identifier = extension?.identifier;
  if (typeof identifier === "string") return identifier;
  return identifier?.value ?? extension?.id;
}

/** The title each contributed view ships with, by view id. A tree view's
 * registration carries none, and the exthost only sends a title once the
 * extension sets one, so the manifest is where a view's first title lives. */
function contributedViews(extensions) {
  const titles = {};
  for (const extension of extensions) {
    const views = extension?.contributes?.views;
    if (!views || typeof views !== "object") continue;
    for (const location of Object.values(views)) {
      for (const view of Array.isArray(location) ? location : []) {
        if (typeof view?.id === "string" && typeof view.name === "string")
          titles[view.id] = view.name;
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
}) {
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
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
  let exthost = null;
  let environment = null;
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
    environment = await channel.call(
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

    exthost = await openWire({
      host: runtime.host,
      port: runtime.port,
      label: "extensionHost",
      timeoutMs: limits.connect,
    });
    await handshake(
      exthost.wire,
      2,
      {
        language: "en",
        env: { ...process.env, TTYX_LSP_FACADE: relayAddress },
      },
      limits.handshake,
    );
    const ready = await exthost.wire.next("regular", limits.ready);
    if (ready.length !== 1 || ready.readUInt8(0) !== 2)
      throw new Error("the extension host did not report readiness");

    const activationEvents = {};
    const myExtensions = [];
    for (const extension of allExtensions) {
      const id = extensionId(extension);
      if (!id) continue;
      activationEvents[String(id).toLowerCase()] =
        extension.activationEvents ?? [];
      myExtensions.push(id);
    }
    const initData = {
      autoStart: true,
      version: manifest.runtimeVersion,
      quality: "stable",
      uiKind: 1,
      logLevel: 3,
      loggers: [],
      logsLocation: environment.logsPath,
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
      extensions: { activationEvents, allExtensions, myExtensions },
      workspace: {
        id: workspaceId,
        name: workspaceName,
        transient: false,
        configuration: null,
        isUntitled: false,
      },
    };
    exthost.wire.send(Buffer.from(JSON.stringify(initData), "utf8"));
    const initialized = await exthost.wire.next("regular", limits.initialized);
    if (initialized.length !== 1 || initialized.readUInt8(0) !== 1)
      throw new Error("the extension host did not finish initialization");

    let mainThread = null;
    const rpc = new Rpc(exthost.wire, {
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

    let resolveClosed;
    const closed = new Promise((resolve) => {
      resolveClosed = resolve;
    });
    management.wire.onClose(() =>
      resolveClosed("the VS Code server closed the management connection"),
    );
    exthost.wire.onClose(() =>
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
        exthost.wire.sendDisconnect();
        management.wire.sendDisconnect();
        exthost.wire.dispose();
        management.wire.dispose();
      },
    };
  } catch (error) {
    exthost?.wire.dispose();
    management.wire.dispose();
    if (error?.acknowledged === false) {
      const tail = await logTail(environment?.logsPath);
      const enriched = new Error(`${error.message}${tail ? `\n${tail}` : ""}`);
      enriched.acknowledged = false;
      throw enriched;
    }
    throw error;
  }
}
