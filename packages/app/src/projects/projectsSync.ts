import { fetchProjectsOrDefault } from "./projectsApi";
import type { ProjectEntry } from "./projectsPersistence";
import { getSharedProjectsModel, projectEntries } from "./projectsStore";

/**
 * The alias a project the client has never named gets: its folder's name, or
 * its identifier when the path names none (the fallback path of a server
 * that cannot report its file root).
 */
function defaultAlias(path: string, id: string): string {
  return path.split("/").filter(Boolean).pop() ?? id;
}

/**
 * Reconcile the persisted list with the projects the server holds.
 *
 * The server owns the roots and the list of registered projects; the client
 * owns the aliases and the active choice. A project that left the server
 * leaves the list (the model repairs the active project when it was the one
 * that went); a project the client already knows keeps its alias.
 *
 * A server that does not offer the project operations answers 404 to the
 * listing, and `fetchProjectsOrDefault` reports the default project alone —
 * so an older server still shows the workspace.
 */
export async function syncProjectsFromServer(): Promise<void> {
  const listing = await fetchProjectsOrDefault();
  const known = new Map(projectEntries().map((entry) => [entry.id, entry]));
  const projects: ProjectEntry[] = listing.projects.map((project) => ({
    id: project.id,
    alias:
      known.get(project.id)?.alias ?? defaultAlias(project.path, project.id),
    path: project.path,
  }));
  getSharedProjectsModel().setProjects(projects);
}
