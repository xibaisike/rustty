import { ChannelClient, serialize } from "@ttyx/vscode-protocol";

import { handshake, openWire } from "../relay/connect.js";
import { authorityOf } from "../relay/uri.js";

export interface PipeTimeouts {
  connect: number;
  handshake: number;
  startup: number;
}

export const DEFAULT_TIMEOUTS: Readonly<PipeTimeouts> = Object.freeze({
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

/** What the runtime reports about itself and the extensions it scanned. */
export interface RuntimeScan {
  /** The runtime's remote authority, as the browser host mints URIs under it. */
  readonly authority: string;
  readonly environment: PipeEnvironment;
  /** The scanned extension descriptions the browser host embeds in its initData. */
  readonly extensions: unknown[];
}

export interface ScanRuntimeOptions {
  runtime: { host: string; port: number };
  timeouts?: Partial<PipeTimeouts>;
  log?: (message: string) => void;
}

export interface ScannedRuntime extends RuntimeScan {
  /** Closes the management connection the scan opened. */
  close(): void;
}

/**
 * The first half of a pipe session: one management connection to the runtime,
 * its control handshake, its environment data and its extension scan. The pipe
 * keeps the connection open for the session it goes on to serve; a caller that
 * only wanted the scan closes it.
 *
 * No extension-host connection is opened here, so a scan never starts a session.
 */
export async function scanRuntimeExtensions({
  runtime,
  timeouts = {},
  log = () => {},
}: ScanRuntimeOptions): Promise<ScannedRuntime> {
  const limits: PipeTimeouts = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const authority = authorityOf(runtime.host, runtime.port);

  const management = await openWire({
    host: runtime.host,
    port: runtime.port,
    label: "management",
    timeoutMs: limits.connect,
  });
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
    log(`scanned ${extensions.length} extension(s)`);
    return {
      authority,
      environment: {
        logsPath: environment.logsPath,
        appRoot: environment.appRoot,
        globalStorageHome: environment.globalStorageHome,
        workspaceStorageHome: environment.workspaceStorageHome,
      },
      extensions,
      close: () => management.wire.dispose(),
    };
  } catch (error) {
    management.wire.dispose();
    throw error;
  }
}
