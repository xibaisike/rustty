import { ChannelClient, serialize } from "@ttyx/vscode-protocol";

import { handshake, openUpgrade, openWire } from "../relay/connect.js";
import { authorityOf } from "../relay/uri.js";
import { encodeControlFrame, type Leg, openLeg } from "./leg.js";

export interface PipeTimeouts {
  connect: number;
  handshake: number;
  startup: number;
}

const DEFAULT_TIMEOUTS: Readonly<PipeTimeouts> = Object.freeze({
  connect: 15000,
  handshake: 15000,
  startup: 25000,
});

/**
 * What the browser host needs out of the runtime's environment data; the
 * storage homes are the runtime's own URI objects, passed through unchanged.
 */
export interface PipeEnvironment {
  readonly logsPath?: unknown;
  readonly appRoot?: unknown;
  readonly globalStorageHome?: unknown;
  readonly workspaceStorageHome?: unknown;
}

/** The control message the pipe sends to the browser before the leg starts. */
export const PIPE_SCAN_MESSAGE = "ttyx/pipe-scan";

export interface PipeScanMessage {
  type: typeof PIPE_SCAN_MESSAGE;
  authority: string;
  environment: PipeEnvironment;
  extensions: unknown[];
}

export interface StartPipeSessionOptions {
  runtime: { host: string; port: number };
  timeouts?: Partial<PipeTimeouts>;
  log?: (message: string) => void;
}

export interface PipeSession {
  /** The runtime's remote authority, as the browser host mints URIs under it. */
  readonly authority: string;
  readonly environment: PipeEnvironment;
  /** The scanned extension descriptions the browser host embeds in its initData. */
  readonly extensions: unknown[];
  /** The extension-host leg, forwarded as the runtime's own bytes. */
  readonly leg: Leg;
  dispose(): void;
}

/**
 * Opens the runtime's management and extension-host connections, performs the
 * control handshake and the extension scan, and hands back the extension-host
 * leg as raw bytes. Everything the runtime expects from a local peer stays
 * here; the browser host authors the initialization data and answers the calls.
 */
export async function startPipeSession({
  runtime,
  timeouts = {},
  log = () => {},
}: StartPipeSessionOptions): Promise<PipeSession> {
  const limits: PipeTimeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const authority = authorityOf(runtime.host, runtime.port);

  const management = await openWire({
    host: runtime.host,
    port: runtime.port,
    label: "management",
    timeoutMs: limits.connect,
  });
  let leg: Leg | null = null;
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
    const environment = await channel.call<PipeEnvironment>(
      "remoteextensionsenvironment",
      "getEnvironmentData",
      { remoteAuthority: authority },
      limits.startup,
    );
    if (!environment)
      throw new Error("the VS Code server returned no environment data");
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
    const extensions = Array.isArray(scanned) ? scanned : [];
    log(`pipe scanned ${extensions.length} extension(s)`);

    const exthost = await openUpgrade({
      host: runtime.host,
      port: runtime.port,
      label: "extensionHost",
      timeoutMs: limits.connect,
    });
    const scan: PipeScanMessage = {
      type: PIPE_SCAN_MESSAGE,
      authority,
      environment: {
        logsPath: environment.logsPath,
        appRoot: environment.appRoot,
        globalStorageHome: environment.globalStorageHome,
        workspaceStorageHome: environment.workspaceStorageHome,
      },
      extensions,
    };
    leg = await openLeg({
      socket: exthost.socket,
      rest: exthost.rest,
      label: "extensionHost",
      desiredConnectionType: 2,
      args: { language: "en", env: { ...process.env } },
      announce: encodeControlFrame(scan),
      timeoutMs: limits.handshake,
    });

    const opened = leg;
    return {
      authority,
      environment: scan.environment,
      extensions,
      leg: opened,
      dispose() {
        opened.close();
        management.wire.dispose();
      },
    };
  } catch (error) {
    leg?.close();
    management.wire.dispose();
    throw error;
  }
}
