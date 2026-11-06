import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ProcessModel } from "../models/ProcessModel";

/**
 * Controller — subscribes a ProcessModel instance and returns snapshot fields
 * plus bound actions.
 *
 * Ownership: per-mount. Each ProcessesSection gets its own ProcessModel.
 */
export function useProcessController() {
  const [model] = useState(() => new ProcessModel());

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  // Start polling on mount, stop on unmount.
  useEffect(() => {
    model.startPolling();
    return () => model.stopPolling();
  }, [model]);

  const actions = useMemo(
    () => ({
      refresh: () => void model.refresh(),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
