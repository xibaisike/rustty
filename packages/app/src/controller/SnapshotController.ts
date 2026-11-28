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

  // Drive the model's session; it starts/stops polling internally. The
  // session change must not dispose the model: the instance outlives it
  // (it is per-mount), and disposing here would drop the store's
  // listeners, so the panel would never hear the response.
  useEffect(() => {
    model.setSession(sessionId);
  }, [sessionId, model]);

  // The model belongs to this mount: release it when the panel goes away.
  useEffect(() => () => model.dispose(), [model]);

  const actions = useMemo(
    () => ({
      refresh: () => void model.refresh(),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
