import { apiUrl } from "../utils/apiUrl";
import { DEFAULT_PROJECT_ID } from "./projectsStore";

/** A project as the server reports it: its identifier and its pinned path. */
export interface ServerProject {
  id: string;
  path: string;
  /** Whether this project answers requests that name no project. */
  default: boolean;
}

/** The server's project listing. */
export interface ProjectListing {
  projects: ServerProject[];
  defaultId: string;
}

/** A project operation the server refused. */
export class ProjectsApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ProjectsApiError";
    this.status = status;
    this.code = code;
  }
}

interface ErrorBody {
  error?: string;
  message?: string;
}

async function throwProjectsError(response: Response): Promise<never> {
  let body: ErrorBody = {};
  try {
    body = (await response.json()) as ErrorBody;
  } catch {
    // A proxy may answer with a non-JSON body; the status still carries.
  }
  throw new ProjectsApiError(
    response.status,
    body.error ?? "request_failed",
    body.message ?? "The project request failed: " + response.status,
  );
}

/**
 * GET /api/projects — every registered project, in registration order. A
 * server that does not offer the operation answers 404; the caller treats
 * that as "no projects beyond the default".
 */
export async function fetchProjects(): Promise<ProjectListing> {
  const response = await fetch(apiUrl("/api/projects"));
  if (!response.ok) await throwProjectsError(response);
  return (await response.json()) as ProjectListing;
}

/**
 * POST /api/projects — register an absolute path as a project. The server
 * refuses a path that names no directory or that resolves outside the
 * permitted parent.
 */
export async function registerProject(path: string): Promise<ServerProject> {
  const response = await fetch(apiUrl("/api/projects"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) await throwProjectsError(response);
  return (await response.json()) as ServerProject;
}

/**
 * GET /api/projects — every registered project, with the default project
 * folded in as a fallback.
 *
 * A server that predates the project operations answers 404 to the
 * listing; such a server has exactly one project — the default one, the
 * file root — so the client reports that and the workspace keeps
 * working. The default project's path comes from the file-root endpoint,
 * which such a server does have.
 */
export async function fetchProjectsOrDefault(): Promise<ProjectListing> {
  try {
    return await fetchProjects();
  } catch (error) {
    if (!(error instanceof ProjectsApiError) || error.status !== 404) {
      throw error;
    }
    return {
      projects: [
        {
          id: DEFAULT_PROJECT_ID,
          path: await defaultProjectPath(),
          default: true,
        },
      ],
      defaultId: DEFAULT_PROJECT_ID,
    };
  }
}

/** The default project's canonical path, or "" when it cannot be read. */
async function defaultProjectPath(): Promise<string> {
  try {
    const response = await fetch(apiUrl("/api/files/root"));
    if (!response.ok) return "";
    const body = (await response.json()) as { path?: unknown };
    return typeof body.path === "string" ? body.path : "";
  } catch {
    return "";
  }
}

/** DELETE /api/projects/:id — drop a registered project. */
export async function removeProject(id: string): Promise<void> {
  const response = await fetch(apiUrl("/api/projects/" + encodeURIComponent(id)), {
    method: "DELETE",
  });
  if (!response.ok) await throwProjectsError(response);
}
