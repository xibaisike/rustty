import { useMemo, useSyncExternalStore } from "react";
import { lspCatalogModel } from "../models/LspCatalogModel";

/**
 * Controller — subscribes the app-wide LSP catalog model and returns its
 * snapshot fields plus bound actions (GitController style).
 *
 * Ownership: singleton. The Settings LSP section renders it, and the editor
 * attach path reads the same model through `lookup`, so a Settings refetch
 * immediately reaches every consumer.
 */

/** Bound action; stable so React consumers see an identity-stable callback. */
function refresh(): void {
  void lspCatalogModel.refresh();
}

export function useLspCatalog() {
  const snapshot = useSyncExternalStore(
    lspCatalogModel.subscribe,
    lspCatalogModel.getSnapshot,
    lspCatalogModel.getSnapshot,
  );

  return useMemo(
    () => ({ ...snapshot, refresh, model: lspCatalogModel }),
    [snapshot],
  );
}
