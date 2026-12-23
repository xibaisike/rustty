import { ChannelClient, serialize } from "@ttyx/vscode-protocol";
import { handshake, openWire } from "../relay/connect.js";
import { authorityOf } from "../relay/uri.js";
import { GalleryError } from "./registry.js";
const CONNECT_TIMEOUT_MS = 15e3;
const CALL_TIMEOUT_MS = 12e4;
function identifierOf(extension) {
  const identifier = extension?.identifier;
  if (typeof identifier?.id === "string") return identifier.id;
  return typeof identifier?.value === "string" ? identifier.value : null;
}
function versionOf(extension) {
  const local = extension;
  if (typeof local?.version === "string") return local.version;
  return typeof local?.manifest?.version === "string" ? local.manifest.version : null;
}
async function withExtensionsChannel(runtime, run) {
  const authority = authorityOf(runtime.host, runtime.port);
  const management = await openWire({
    host: runtime.host,
    port: runtime.port,
    label: "management",
    timeoutMs: CONNECT_TIMEOUT_MS
  });
  let channel;
  try {
    const answer = await handshake(
      management.wire,
      1,
      void 0,
      CONNECT_TIMEOUT_MS
    );
    if (answer?.type !== "ok")
      throw new Error(
        `the VS Code server refused the management connection: ${JSON.stringify(answer)}`
      );
    channel = new ChannelClient(management.wire, "management");
    management.wire.send(
      serialize({ clientId: "renderer", remoteAuthority: authority })
    );
    await channel.initialized;
  } catch (error) {
    management.wire.dispose();
    throw new GalleryError(
      502,
      "gallery_runtime_unavailable",
      `the VS Code server could not be reached: ${String(error?.message ?? error).slice(0, 300)}`
    );
  }
  try {
    return await run({
      async installed() {
        const list = await channel.call(
          "extensions",
          "getInstalled",
          [1, void 0, void 0, void 0],
          CALL_TIMEOUT_MS
        );
        return Array.isArray(list) ? list : [];
      },
      install: (archivePath) => channel.call(
        "extensions",
        "install",
        [
          {
            $mid: 1,
            scheme: "vscode-remote",
            authority,
            path: archivePath,
            query: "",
            fragment: ""
          },
          {}
        ],
        CALL_TIMEOUT_MS
      ),
      async uninstall(extension) {
        await channel.call(
          "extensions",
          "uninstall",
          [extension, {}],
          CALL_TIMEOUT_MS
        );
      }
    });
  } finally {
    management.wire.dispose();
  }
}
export {
  identifierOf,
  versionOf,
  withExtensionsChannel
};
