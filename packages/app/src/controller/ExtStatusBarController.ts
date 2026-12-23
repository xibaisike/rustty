import { useMemo, useSyncExternalStore } from "react";
import { appExtensionHosts } from "../extensionHost/appHosts";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type { LspStatusBarCommand } from "../lsp/sessionManager";
import {
  type ExtStatusBarEntry,
  extStatusBarModel,
} from "../models/ExtStatusBarModel";

/**
 * Controller — subscribes the app-wide extension status model and returns its
 * items plus the bound activations (LspStatusController style). An activation
 * addresses the source the entry came from: an app extension-host entry runs
 * in that host, while an LSP-session entry addresses the session the snapshot
 * currently names, read at call time.
 */

const messageOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

function runCommand(
  source: ExtStatusBarEntry["source"],
  command: LspStatusBarCommand,
): void {
  if (source === "host") {
    void appExtensionHosts()
      .executeCommand(command.id, command.arguments)
      .catch((error: unknown) => {
        console.debug(
          `[extensionHost] ${command.id} failed: ${messageOf(error)}`,
        );
      });
    return;
  }
  const { presetId, path } = extStatusBarModel.getSnapshot();
  if (presetId === null || path === null) return;
  lspSessionManager.activateStatusBarCommand(presetId, path, command);
}

function activate(entry: ExtStatusBarEntry): void {
  if (entry.command) runCommand(entry.source, entry.command);
}

export function useExtStatusBar() {
  const snapshot = useSyncExternalStore(
    extStatusBarModel.subscribe,
    extStatusBarModel.getSnapshot,
    extStatusBarModel.getSnapshot,
  );

  return useMemo(() => ({ ...snapshot, activate, runCommand }), [snapshot]);
}
