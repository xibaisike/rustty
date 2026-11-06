import { GitQueryModel, type GitQueryClient } from "../../models/GitQueryModel";

/**
 * Process-wide Git query store shared by every consumer (the Git panel, the
 * Info panel's git rows, ...). All subscribers observe one snapshot — and
 * therefore one set of backend queries — for the store's current
 * `{ sessionId, cwd }` context, instead of each panel polling in parallel.
 */
let shared: GitQueryModel | null = null;

export function sharedGitQueryStore(client?: GitQueryClient): GitQueryModel {
  if (!shared) shared = new GitQueryModel(client);
  return shared;
}

/** Tests only: dispose and drop the singleton so tests start from scratch. */
export function resetSharedGitQueryStore(): void {
  shared?.dispose();
  shared = null;
}
