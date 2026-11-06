import { useMemo, useSyncExternalStore } from "react";
import {
  resetSharedGitQueryStore,
  sharedGitQueryStore,
} from "../components/git/sharedGitQueryStore";
import type { GitQueryClient, GitQueryModel } from "../models/GitQueryModel";
import type {
  BranchOperation,
  ChangesOperation,
  StashOperation,
} from "../utils/gitApi";

/**
 * Controller — subscribes the process-wide Git query store and returns
 * snapshot fields plus bound actions.
 *
 * Ownership: one singleton, owned by `sharedGitQueryStore` (the canonical
 * composition root for the Git model). The Git panel, the Info panel's git
 * rows, and the context rail's badge resolve it through that one factory, so
 * they render identical git data from one set of backend queries.
 */
function getSharedGitModel(client?: GitQueryClient): GitQueryModel {
  return sharedGitQueryStore(client);
}

export function useGitController(client?: GitQueryClient) {
  const model = getSharedGitModel(client);

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  const actions = useMemo(
    () => ({
      setContext: model.setContext.bind(model),
      refresh: () => void model.refresh(),
      invalidate: model.invalidate.bind(model),
      performStash: (
        operation: StashOperation,
        options?: { stashId?: string; message?: string },
      ) => model.performStash(operation, options),
      performBranch: (
        operation: BranchOperation,
        options: { name?: string; startPoint?: string; newName?: string },
      ) => model.performBranch(operation, options),
      performChanges: (operation: ChangesOperation) =>
        model.performChanges(operation),
      dispose: model.dispose.bind(model),
    }),
    [model],
  );

  return useMemo(
    () => ({ ...snapshot, ...actions, model }),
    [snapshot, actions, model],
  );
}

/** Reset the shared model (for testing). */
export function resetSharedGitModel(): void {
  resetSharedGitQueryStore();
}
