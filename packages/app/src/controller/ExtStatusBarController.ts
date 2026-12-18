import { useMemo, useSyncExternalStore } from "react";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type {
  LspStatusBarCommand,
  LspStatusBarEntry,
} from "../lsp/sessionManager";
import { extStatusBarModel } from "../models/ExtStatusBarModel";

/**
 * Controller — subscribes the app-wide extension status model and returns its
 * items plus the bound activations (LspStatusController style). An activation
 * addresses the session the snapshot currently names, read at call time: the
 * item's own command when clicked, or a command a trusted tooltip link names.
 */

function runCommand(command: LspStatusBarCommand): void {
  const { presetId, path } = extStatusBarModel.getSnapshot();
  if (presetId === null || path === null) return;
  lspSessionManager.activateStatusBarCommand(presetId, path, command);
}

function activate(entry: LspStatusBarEntry): void {
  if (entry.command) runCommand(entry.command);
}

export function useExtStatusBar() {
  const snapshot = useSyncExternalStore(
    extStatusBarModel.subscribe,
    extStatusBarModel.getSnapshot,
    extStatusBarModel.getSnapshot,
  );

  return useMemo(() => ({ ...snapshot, activate, runCommand }), [snapshot]);
}
