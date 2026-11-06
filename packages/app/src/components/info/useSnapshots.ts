// Backward-compatible re-export. The canonical location is now
// src/models/SnapshotModel + src/controller/SnapshotController.
export { SnapshotModel } from "../../models/SnapshotModel";
export type { SnapshotSnapshot } from "../../models/SnapshotModel";

import { useSnapshotController } from "../../controller/SnapshotController";
import type { SnapshotListResponse } from "../../utils/snapshotApi";

/** Backward-compatible view type. */
export interface SnapshotListView {
  data: SnapshotListResponse | null;
  loading: boolean;
  stale: boolean;
}

/**
 * @deprecated Use `useSnapshotController` from `../../controller/SnapshotController` instead.
 */
export function useSnapshots(session: string | null): {
  view: SnapshotListView;
  refresh: () => void;
} {
  const { data, status, stale, refresh } = useSnapshotController(session);
  return {
    view: { data, loading: status === "loading", stale },
    refresh: () => void refresh(),
  };
}
