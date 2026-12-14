import { useMemo, useSyncExternalStore } from "react";
import { lspSessionManager } from "../lsp/lspSessionManager";
import { lspStatusModel } from "../models/LspStatusModel";
import { setLspEnabled } from "../settings/lspEnablement";

/**
 * Controller — subscribes the app-wide LSP status model and returns its
 * snapshot plus bound actions (LspCatalogController style).
 *
 * Ownership: singleton. The dock status bar's LSP item is the only consumer;
 * the actions address the session the snapshot currently names, read at call
 * time so a menu left open across a state change acts on the live session.
 */

/** The session the item names, once it has an identity to act on. */
function address(): { presetId: string; root: string } | null {
  const { presetId, root } = lspStatusModel.getSnapshot();
  return presetId === null || root === null ? null : { presetId, root };
}

function restart(): void {
  const target = address();
  if (target) lspSessionManager.restart(target.presetId, target.root);
}

function stop(): void {
  const target = address();
  if (target) lspSessionManager.stop(target.presetId, target.root);
}

function start(): void {
  const target = address();
  if (target) lspSessionManager.start(target.presetId, target.root);
}

/** The disabled entry's way back: the same per-device switch Settings writes. */
function enable(): void {
  const { presetId } = lspStatusModel.getSnapshot();
  if (presetId !== null) setLspEnabled(presetId, true);
}

export function useLspStatus() {
  const snapshot = useSyncExternalStore(
    lspStatusModel.subscribe,
    lspStatusModel.getSnapshot,
    lspStatusModel.getSnapshot,
  );

  return useMemo(
    () => ({ ...snapshot, restart, stop, start, enable }),
    [snapshot],
  );
}
