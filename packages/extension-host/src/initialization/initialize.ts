import { NID, type Rpc } from "@ttyx/vscode-protocol";
import type { ConfigurationInitData } from "./configuration.js";
import type { WorkspaceData } from "./workspace.js";

export interface InitializeExtensionHostOptions {
  /** The host side of the call protocol, for the calls the host makes. */
  readonly rpc: Rpc;
  readonly workspace: WorkspaceData;
  readonly configuration: ConfigurationInitData;
  /**
   * Whether extensions may treat the workspace as trusted. ttyx serves the
   * operator's own workspace and hosts only extensions that operator installed.
   */
  readonly trusted?: boolean;
}

/**
 * Hands the extension host the configuration and the workspace that activation
 * reads: it opens neither barrier until these calls arrive, so no extension
 * activates — and `onCommand` activation never resolves — before the host has
 * supplied them.
 */
export async function initializeExtensionHost({
  rpc,
  workspace,
  configuration,
  trusted = true,
}: InitializeExtensionHostOptions): Promise<void> {
  await rpc.call(NID.ExtHostConfiguration, "$initializeConfiguration", [
    configuration,
  ]);
  await rpc.call(NID.ExtHostWorkspace, "$initializeWorkspace", [
    workspace,
    workspace.mode,
    trusted,
  ]);
}
