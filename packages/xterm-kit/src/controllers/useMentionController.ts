import { useMemo, useState, useSyncExternalStore } from "react";

import { MentionModel } from "../models/Mention";
import type { WorkspaceFilePort } from "../workspace/fileTree";

/** One independent mention state model per prompt editor. */
export function useMentionController() {
  const [model] = useState(() => new MentionModel());
  const snapshot = useSyncExternalStore(
    model.subscribe,
    model.getSnapshot,
    model.getSnapshot,
  );
  const actions = useMemo(
    () => ({
      sync: (text: string, caret: number) => model.sync(text, caret),
      setQuery: (query: Parameters<typeof model.setQuery>[0]) =>
        model.setQuery(query),
      close: () => model.close(),
      dismiss: () => model.dismiss(),
      setActiveIndex: (index: number) => model.setActiveIndex(index),
      moveActiveIndex: (delta: number, rowCount: number) =>
        model.moveActiveIndex(delta, rowCount),
      configureWorkspace: (port: WorkspaceFilePort | undefined, cwd: string) =>
        model.configureWorkspace(port, cwd),
      loadDirectory: (path: string) => model.loadDirectory(path),
      toggleDirectory: (entry: Parameters<typeof model.toggleDirectory>[0]) =>
        model.toggleDirectory(entry),
    }),
    [model],
  );
  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
