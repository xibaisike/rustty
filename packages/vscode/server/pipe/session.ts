import { openUpgrade } from "../relay/connect.js";
import { encodeControlFrame, type Leg, openLeg } from "./leg.js";
import {
  DEFAULT_TIMEOUTS,
  type PipeEnvironment,
  type PipeTimeouts,
  scanRuntimeExtensions,
} from "./scan.js";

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
  const scanned = await scanRuntimeExtensions({ runtime, timeouts, log });
  let leg: Leg | null = null;
  try {
    const exthost = await openUpgrade({
      host: runtime.host,
      port: runtime.port,
      label: "extensionHost",
      timeoutMs: limits.connect,
    });
    const scan: PipeScanMessage = {
      type: PIPE_SCAN_MESSAGE,
      authority: scanned.authority,
      environment: scanned.environment,
      extensions: scanned.extensions,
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
      authority: scanned.authority,
      environment: scan.environment,
      extensions: scanned.extensions,
      leg: opened,
      dispose() {
        opened.close();
        scanned.close();
      },
    };
  } catch (error) {
    leg?.close();
    scanned.close();
    throw error;
  }
}
