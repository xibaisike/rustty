// Backward-compatible re-export. The canonical location is now src/models/TreeModel.
export { TreeModel as TreeStore } from "../../models/TreeModel";
export type { TreeSnapshot, DirectoryState, TreeLoader } from "../../models/TreeModel";
import { useSyncExternalStore } from "react";
import type { TreeModel } from "../../models/TreeModel";
import type { TreeSnapshot } from "../../models/TreeModel";

export function useTreeStore(store: TreeModel): TreeSnapshot {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
