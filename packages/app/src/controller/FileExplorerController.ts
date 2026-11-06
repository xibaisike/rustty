import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { TreeModel } from "../models/TreeModel";
import type { TreeSnapshot } from "../models/TreeModel";

/**
 * Controller — subscribes a TreeModel instance and returns snapshot fields
 * plus bound actions. The only file that imports both Model and View concerns.
 *
 * Ownership: per-mount. Each FileExplorerPanel gets its own TreeModel instance,
 * so closing one panel does not affect another.
 */
export function useFileExplorerController() {
  const [model] = useState(() => new TreeModel());

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  const actions = useMemo(
    () => ({
      load: model.load.bind(model),
      loadDirectory: model.loadDirectory.bind(model),
      appendPage: model.appendPage.bind(model),
      appendDirectoryPage: model.appendDirectoryPage.bind(model),
      toggleExpanded: model.toggleExpanded.bind(model),
      setExpanded: model.setExpanded.bind(model),
      setSelected: model.setSelected.bind(model),
      reset: model.reset.bind(model),
      invalidateForEvent: model.invalidateForEvent.bind(model),
      handleWatchEvent: model.handleWatchEvent.bind(model),
      markStale: model.markStale.bind(model),
      getDirectory: model.getDirectory.bind(model),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions, model }), [snapshot, actions, model]);
}

/**
 * Shared singleton variant: one TreeModel for the entire app.
 * Use when multiple panels must share expansion/selection state.
 */
let sharedModel: TreeModel | undefined;

function getSharedTreeModel(): TreeModel {
  sharedModel ??= new TreeModel();
  return sharedModel;
}

export function useSharedFileExplorerController() {
  const model = getSharedTreeModel();

  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );

  const actions = useMemo(
    () => ({
      load: model.load.bind(model),
      loadDirectory: model.loadDirectory.bind(model),
      appendPage: model.appendPage.bind(model),
      appendDirectoryPage: model.appendDirectoryPage.bind(model),
      toggleExpanded: model.toggleExpanded.bind(model),
      setExpanded: model.setExpanded.bind(model),
      setSelected: model.setSelected.bind(model),
      reset: model.reset.bind(model),
      invalidateForEvent: model.invalidateForEvent.bind(model),
      handleWatchEvent: model.handleWatchEvent.bind(model),
      markStale: model.markStale.bind(model),
      getDirectory: model.getDirectory.bind(model),
    }),
    [model],
  );

  return useMemo(() => ({ ...snapshot, ...actions, model }), [snapshot, actions, model]);
}
