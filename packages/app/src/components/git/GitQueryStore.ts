// Backward-compatible re-export. The canonical location is now src/models/GitQueryModel.
export { GitQueryModel as GitQueryStore } from "../../models/GitQueryModel";
export type {
  GitQuerySnapshot,
  GitQueryClient,
  GitData,
} from "../../models/GitQueryModel";
import { useSyncExternalStore } from "react";
import type { GitQueryModel } from "../../models/GitQueryModel";
import type { GitQuerySnapshot } from "../../models/GitQueryModel";

export function useGitQuery(store: GitQueryModel): GitQuerySnapshot {
  return useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
}
