/**
 * The runtime's extension management, reached the way the scan reaches the
 * scanner: one management connection, the control handshake, and calls on the
 * `extensions` channel. No extension-host session is started, and the runtime
 * performs the install inside the server that is already running.
 */
import { ChannelClient, serialize } from "@ttyx/vscode-protocol";

import { handshake, openWire } from "../relay/connect.js";
import { authorityOf } from "../relay/uri.js";
import { GalleryError } from "./registry.js";

export interface RuntimeAddress {
  readonly host: string;
  readonly port: number;
}

export interface ExtensionsChannel {
  /** The user extensions the runtime has installed. */
  installed(): Promise<unknown[]>;
  /** Installs a local archive; the runtime replaces an installed version. */
  install(archivePath: string): Promise<unknown>;
  /** Removes an installed extension, keeping its stored data. */
  uninstall(extension: unknown): Promise<void>;
}

const CONNECT_TIMEOUT_MS = 15000;
const CALL_TIMEOUT_MS = 120000;

/** The identifier the runtime reports for an installed extension. */
export function identifierOf(extension: unknown): string | null {
  const identifier = (extension as { identifier?: unknown } | null)?.identifier as
    | { id?: unknown; value?: unknown }
    | undefined;
  if (typeof identifier?.id === "string") return identifier.id;
  return typeof identifier?.value === "string" ? identifier.value : null;
}

/** The version the runtime reports for an installed extension. */
export function versionOf(extension: unknown): string | null {
  const local = extension as
    | { version?: unknown; manifest?: { version?: unknown } }
    | null;
  if (typeof local?.version === "string") return local.version;
  return typeof local?.manifest?.version === "string"
    ? local.manifest.version
    : null;
}

export async function withExtensionsChannel<T>(
  runtime: RuntimeAddress,
  run: (channel: ExtensionsChannel) => Promise<T>,
): Promise<T> {
  const authority = authorityOf(runtime.host, runtime.port);
  const management = await openWire({
    host: runtime.host,
    port: runtime.port,
    label: "management",
    timeoutMs: CONNECT_TIMEOUT_MS,
  });
  let channel: ChannelClient;
  try {
    const answer = await handshake(
      management.wire,
      1,
      undefined,
      CONNECT_TIMEOUT_MS,
    );
    if (answer?.type !== "ok")
      throw new Error(
        `the VS Code server refused the management connection: ${JSON.stringify(answer)}`,
      );
    channel = new ChannelClient(management.wire, "management");
    management.wire.send(
      serialize({ clientId: "renderer", remoteAuthority: authority }),
    );
    await channel.initialized;
  } catch (error) {
    management.wire.dispose();
    throw new GalleryError(
      502,
      "gallery_runtime_unavailable",
      `the VS Code server could not be reached: ${String((error as Error | null)?.message ?? error).slice(0, 300)}`,
    );
  }
  try {
    return await run({
      async installed() {
        const list = await channel.call(
          "extensions",
          "getInstalled",
          [1, undefined, undefined, undefined],
          CALL_TIMEOUT_MS,
        );
        return Array.isArray(list) ? list : [];
      },
      install: (archivePath) =>
        channel.call(
          "extensions",
          "install",
          [
            {
              $mid: 1,
              scheme: "vscode-remote",
              authority,
              path: archivePath,
              query: "",
              fragment: "",
            },
            {},
          ],
          CALL_TIMEOUT_MS,
        ),
      async uninstall(extension) {
        await channel.call(
          "extensions",
          "uninstall",
          [extension, {}],
          CALL_TIMEOUT_MS,
        );
      },
    });
  } finally {
    management.wire.dispose();
  }
}
