import { loadProjects, saveProjects } from "./projectsPersistence";
import type { ProjectEntry } from "./projectsPersistence";
import { ProjectsModel } from "./ProjectsModel";

/**
 * Store — the app-wide projects model and the non-React accessors to it.
 *
 * The project list and the active project are workspace-wide facts: the
 * file explorer, the extension host and every workspace file request
 * follow them, and they must survive panel unmounts. The model therefore
 * lives in one lazily created singleton rather than in a component.
 *
 * This module is deliberately free of React imports: the workspace file
 * API helpers and the extension host's ports are plain modules that must
 * read the active project without dragging a renderer along. The React
 * binding lives in `ProjectsController`.
 */

/** The project the server resolves a request that names no project against. */
export const DEFAULT_PROJECT_ID = "default";

let sharedModel: ProjectsModel | undefined;

/** The shared model, created on first use. */
export function getSharedProjectsModel(): ProjectsModel {
  if (sharedModel === undefined) {
    sharedModel = new ProjectsModel({ load: loadProjects, save: saveProjects });
  }
  return sharedModel;
}

/**
 * Test seam: drop the shared singleton so a test starts from an empty list.
 */
export function __resetProjectsForTests(): void {
  sharedModel = undefined;
}

/**
 * The project identifier a workspace request names.
 *
 * The server resolves a request that names no project against its default
 * project, so the fallback keeps an older server (one that does not offer
 * the project operations at all) working unchanged.
 */
export function activeProjectId(): string {
  return getSharedProjectsModel().store.getState().activeId ?? DEFAULT_PROJECT_ID;
}

/** The persisted project list. */
export function projectEntries(): readonly ProjectEntry[] {
  return getSharedProjectsModel().store.getState().projects;
}

/**
 * The project that owns an absolute path, or null when no project does.
 *
 * The server resolves a session's Git service by the project that owns its
 * working directory; the client can name the same project because the
 * project list carries each project's canonical path. The longest matching
 * root wins, so a project nested in another is the more specific owner.
 */
export function projectOwningPath(
  projects: readonly ProjectEntry[],
  path: string | undefined,
): ProjectEntry | null {
  if (!path) return null;
  const normalized = path.replace(/\/+$/, "");
  let owner: ProjectEntry | null = null;
  for (const project of projects) {
    const root = project.path.replace(/\/+$/, "");
    if (root === "") continue;
    if (normalized !== root && !normalized.startsWith(`${root}/`)) continue;
    if (
      owner === null ||
      root.length > owner.path.replace(/\/+$/, "").length
    ) {
      owner = project;
    }
  }
  return owner;
}

/**
 * Subscribe to the active project.
 *
 * The listener runs with the new project id whenever the active project
 * changes; it does not run for the project that was already active when
 * the subscription was made. Returns the unsubscribe function.
 */
export function subscribeActiveProject(
  listener: (projectId: string) => void,
): () => void {
  const model = getSharedProjectsModel();
  return model.store.subscribe((state, previous) => {
    if (state.activeId === previous.activeId) return;
    listener(state.activeId ?? DEFAULT_PROJECT_ID);
  });
}
