// The app's one LSP session manager (change add-lsp-editor-integration, task
// 5.3). Thin wiring only: the socket comes from the catalog client's
// `/ws/lsp` URL builder, the protocol client from the kit's monaco subpath,
// and the exit report from the app's toast surface.
//
// `useLspDocument` and `FileEditor` are the only consumers of this singleton;
// nothing else in the app touches the manager directly, so tests can `vi.mock`
// this module and drive a stubbed session manager.

import { toast } from "@ttyx/ui-kit";
import { LspClient } from "@ttyx/ui-kit/monaco";

import { lspSocketUrl } from "../utils/lspApi";
import { LspSessionManager } from "./sessionManager";
import type { LspSocketLike } from "./transport";

/**
 * Adapts the browser `WebSocket` event properties to the handle's
 * minimal-property seam. Keeping the adapter here means the session manager's
 * socket type stays a plain record that mock sockets satisfy.
 */
function browserSocket(url: string): LspSocketLike {
  const webSocket = new WebSocket(url);
  const handle: LspSocketLike = {
    send: (data) => webSocket.send(data),
    close: (code, reason) => webSocket.close(code, reason),
    onmessage: null,
    onclose: null,
    onerror: null,
    onopen: null,
  };
  webSocket.onmessage = (event) => {
    handle.onmessage?.({ data: event.data });
  };
  webSocket.onclose = () => handle.onclose?.({});
  webSocket.onerror = () => handle.onerror?.({});
  return handle;
}

/** The tab-wide manager: one session map behind every open editor. */
export const lspSessionManager = new LspSessionManager({
  connect: (presetId, path) => browserSocket(lspSocketUrl(presetId, path)),
  createClient: (transport, options) => new LspClient(transport, options),
  toastError: (title, options) => {
    toast.error(title, options);
  },
  clientInfo: { name: "ttyx" },
});
