import { useMemo, useSyncExternalStore } from "react";
import { lspSessionManager } from "../lsp/lspSessionManager";
import { extOutputModel } from "../models/ExtOutputModel";

/**
 * Controller — subscribes the app-wide extension output model and returns its
 * channels plus the bound clear (ExtStatusBarController style). The clear
 * addresses the session the snapshot currently names, read at call time: the
 * relay drops what it retained and answers with the channel's new content.
 */

function clear(id: string): void {
  const { presetId, path } = extOutputModel.getSnapshot();
  if (presetId === null || path === null) return;
  lspSessionManager.clearOutputChannel(presetId, path, id);
}

export function useExtOutput() {
  const snapshot = useSyncExternalStore(
    extOutputModel.subscribe,
    extOutputModel.getSnapshot,
    extOutputModel.getSnapshot,
  );

  return useMemo(() => ({ ...snapshot, clear }), [snapshot]);
}
