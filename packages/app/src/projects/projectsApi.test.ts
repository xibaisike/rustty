import { afterEach, describe, expect, test, vi } from "vitest";

import {
  fetchProjects,
  fetchProjectsOrDefault,
  ProjectsApiError,
  registerProject,
  removeProject,
} from "./projectsApi";

afterEach(() => vi.restoreAllMocks());

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

describe("projectsApi", () => {
  test("lists the registered projects", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json({
        projects: [
          { id: "default", path: "/srv/project", default: true },
          { id: "p-2", path: "/srv/docs", default: false },
        ],
        defaultId: "default",
      }),
    );

    const listing = await fetchProjects();

    expect(fetchMock.mock.calls[0][0]).toBe("/api/projects");
    expect(listing.defaultId).toBe("default");
    expect(listing.projects).toHaveLength(2);
    expect(listing.projects[1]).toEqual({
      id: "p-2",
      path: "/srv/docs",
      default: false,
    });
  });

  test("registers a project by path", async () => {
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json({ id: "p-2", path: "/srv/docs", default: false }, 201),
    );

    const project = await registerProject("/srv/docs");

    expect(project).toEqual({ id: "p-2", path: "/srv/docs", default: false });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/projects");
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({ path: "/srv/docs" });
  });

  test("removes a project by id", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 204 }));

    await removeProject("p-2");

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("/api/projects/p-2");
    expect(init.method).toBe("DELETE");
  });

  test("a refused registration carries the server's code and reason", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json(
        {
          error: "permission_denied",
          message: "The path is outside the permitted parent.",
          path: "/etc",
        },
        403,
      ),
    );

    const error = await registerProject("/etc").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ProjectsApiError);
    expect(error).toMatchObject({
      status: 403,
      code: "permission_denied",
      message: "The path is outside the permitted parent.",
    });
  });

  test("a server that does not offer the operations falls back to the default project", async () => {
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith("/api/projects")) {
          return json({ message: "not found" }, 404);
        }
        if (url.startsWith("/api/files/root")) {
          return json({ path: "/srv/project" });
        }
        return json({}, 404);
      });

    const listing = await fetchProjectsOrDefault();

    // An older server has exactly one project: the default one.
    expect(listing.defaultId).toBe("default");
    expect(listing.projects).toEqual([
      { id: "default", path: "/srv/project", default: true },
    ]);
    expect(
      fetchMock.mock.calls.some((call) => String(call[0]).startsWith("/api/files/root")),
    ).toBe(true);
  });

  test("the fallback keeps working when the file root cannot be read", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/projects")) return json({}, 404);
      return json({}, 500);
    });

    const listing = await fetchProjectsOrDefault();
    expect(listing.projects).toEqual([
      { id: "default", path: "", default: true },
    ]);
  });

  test("another failure is not mistaken for an absent operation", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({}, 500));

    const error = await fetchProjectsOrDefault().catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ProjectsApiError);
    expect(error).toMatchObject({ status: 500 });
  });
});
