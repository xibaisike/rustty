import { Rpc, type RpcChannel, type RpcDispatch } from "@ttyx/vscode-protocol";

/**
 * The host side of the extension-host call protocol: it answers the calls an
 * extension host makes, and releases a call the extension host cancels
 * instead of answering it late.
 */
export function createHostRpc(channel: RpcChannel, dispatch: RpcDispatch): Rpc {
  return new Rpc(channel, { dispatch, honorCancellation: true });
}
