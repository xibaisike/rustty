import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { SnapshotModel } from "../models/SnapshotModel";

/**
 * Controller — subscribes a SnapshotModel instance and returns snapshot fields
 * plus bound actions.
 *
 * Ownership: per-mount. Each SnapshotsSection gets its own SnapshotModel.
 * The session id is passed in and drives polling.
 */
export function useSnapshotController(sessionId: string | null) {
  const [model] = useState(() => new SnapshotModel());

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  // Drive the model's session; it starts/stops polling internally.
  useEffect(() => {
    model.setSession(sessionId);
    return () => model.dispose();
  }, [sessionId, model]);

  const actions = useMemo(
    () => ({
      refresh: () => void model.refresh(),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
