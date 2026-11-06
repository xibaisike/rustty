// Backward-compatible re-export. The canonical location is now
// src/models/ProcessModel + src/controller/ProcessController.
export { ProcessModel } from "../../models/ProcessModel";
export type { ProcessSnapshotView as ProcessModelSnapshot } from "../../models/ProcessModel";

import type { ProcessSnapshot } from "../../utils/processApi";
import { useProcessController } from "../../controller/ProcessController";

/** Backward-compatible view type. */
export interface ProcessSnapshotView {
  snapshot: ProcessSnapshot | null;
  loading: boolean;
  stale: boolean;
}

/**
 * @deprecated Use `useProcessController` from `../../controller/ProcessController` instead.
 */
export function useProcessSnapshot(): ProcessSnapshotView {
  const { snapshot, status, stale } = useProcessController();
  return { snapshot, loading: status === "loading", stale };
}
