import { useEffect } from "react";
import { useActiveSession } from "../../dock/controller/ActiveSessionController";
import {
  DEFAULT_PROJECT_ID,
  projectOwningPath,
  useProjects,
} from "../../projects/ProjectsController";
import { WatchHub } from "../filesystem/WatchHub";
import { isGitWatchEvent } from "./GitPanel";
import type { GitQuerySnapshot } from "../../models/GitQueryModel";
import { sharedGitQueryStore } from "./sharedGitQueryStore";
import { useGitQuery } from "./GitQueryStore";

/**
 * Point the shared Git query store at the active session's repository, watch
 * the repository so the snapshot stays fresh, and return the snapshot — the
 * one wiring every git-count surface shares (the Info panel's Session
 * section and the context rail's badge). All consumers observe one snapshot,
 * from one set of backend queries, so their counts cannot drift; repeated
 * `setContext` calls for the same session/cwd are no-ops.
 */
export function useSharedGitRepository(): GitQuerySnapshot {
  const { activeSessionId, cwdBySession } = useActiveSession();
  const cwd = activeSessionId ? cwdBySession.get(activeSessionId) : undefined;
  const store = sharedGitQueryStore();
  const snapshot = useGitQuery(store);
  // The repository path the Git service reports is relative to the project
  // that owns the session's working directory, so the watch names that
  // project; the active project is the fallback when no project owns it.
  const { activeId, projects } = useProjects();
  const watchProject =
    projectOwningPath(projects, cwd)?.id ?? activeId ?? DEFAULT_PROJECT_ID;

  useEffect(() => {
    store.setContext(
      activeSessionId && cwd ? { sessionId: activeSessionId, cwd } : null,
    );
  }, [activeSessionId, cwd, store]);

  // Keep counts fresh while a repository is resolved, like the Git panel does.
  const repository =
    snapshot.status === "ready" ? snapshot.data.context.repository : null;
  useEffect(() => {
    if (!repository) return;
    const hub = new WatchHub(
      watchProject,
      repository,
      (event) => {
        if (isGitWatchEvent(event)) store.invalidate();
      },
      () => {},
      () => store.invalidate(),
    );
    hub.start();
    return () => hub.close();
  }, [repository, watchProject, store]);

  return snapshot;
}
