import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { getFileRouting, resetFileRouting } from "../../../../../files/store";
import { projectsApi } from "../../../../../projects/ProjectsController";
import { __resetProjectsForTests } from "../../../../../projects/projectsStore";
import { FilesSection } from "../FilesSection";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** The server's project routes; returns every request the section made. */
function stubProjects(
  overrides: { registerStatus?: number; registerBody?: unknown } = {},
) {
  const calls: Array<{ method: string; url: string; body?: string }> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push({
        method,
        url,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (url.startsWith("/api/projects") && method === "GET") {
        return json({
          projects: [
            { id: "default", path: "/srv/project", default: true },
            { id: "project-1", path: "/srv/docs", default: false },
          ],
          defaultId: "default",
        });
      }
      if (url.startsWith("/api/projects") && method === "POST") {
        return json(
          overrides.registerBody ?? {
            id: "project-2",
            path: "/srv/other",
            default: false,
          },
          overrides.registerStatus ?? 201,
        );
      }
      if (url.startsWith("/api/projects/") && method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      return json({}, 404);
    }),
  );
  return calls;
}

/** The device-local aliases the server has no say over. */
function seedAliases() {
  localStorage.setItem(
    "ttyd-projects",
    JSON.stringify({
      projects: [
        { id: "default", alias: "Core", path: "/srv/project" },
        { id: "project-1", alias: "Docs", path: "/srv/docs" },
      ],
      activeId: "default",
      collapsed: [],
    }),
  );
}

function addSuffix(suffix: string): void {
  fireEvent.change(screen.getByLabelText("Suffix or file name"), {
    target: { value: suffix },
  });
  fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
}

describe("FilesSection", () => {
  beforeEach(() => {
    resetFileRouting();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  test("adds a rule and shows it with its editor", () => {
    render(<FilesSection />);
    expect(
      screen.getByText("No rules yet. Files open in Monaco."),
    ).toBeTruthy();

    fireEvent.change(screen.getByLabelText("Editor"), {
      target: { value: "notebook" },
    });
    addSuffix(".spec.md");

    expect(screen.getByTestId("rule-spec.md")).toBeTruthy();
    expect(getFileRouting().rules).toEqual([
      { suffix: "spec.md", editor: "notebook" },
    ]);
    expect(
      (screen.getByLabelText("Suffix or file name") as HTMLInputElement).value,
    ).toBe("");
  });

  test("rejects a duplicate suffix inline and keeps one rule", () => {
    render(<FilesSection />);
    addSuffix("py");
    addSuffix(".PY");

    expect(screen.getByRole("alert").textContent).toContain(
      "That suffix already has a rule.",
    );
    expect(getFileRouting().rules).toHaveLength(1);
  });

  test("editing a row's editor updates the stored rule", () => {
    render(<FilesSection />);
    addSuffix("py");
    fireEvent.change(screen.getByLabelText("Editor for py"), {
      target: { value: "monaco" },
    });
    expect(getFileRouting().rules).toEqual([
      { suffix: "py", editor: "monaco" },
    ]);
  });

  test("removing a rule deletes only that rule", () => {
    render(<FilesSection />);
    addSuffix("py");
    addSuffix("md");
    fireEvent.click(screen.getByRole("button", { name: "Remove py" }));
    expect(getFileRouting().rules).toEqual([{ suffix: "md", editor: "vim" }]);
  });

  test("changing the default area persists for the next open", () => {
    render(<FilesSection />);
    fireEvent.change(screen.getByLabelText("Default open area"), {
      target: { value: "bottom" },
    });
    expect(getFileRouting().defaultArea).toBe("bottom");
  });

  test("Reset restores the defaults", () => {
    render(<FilesSection />);
    addSuffix("py");
    fireEvent.change(screen.getByLabelText("Default open area"), {
      target: { value: "left" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Reset file settings" }),
    );

    expect(getFileRouting()).toEqual({ rules: [], defaultArea: "center" });
    expect(
      screen.getByText("No rules yet. Files open in Monaco."),
    ).toBeTruthy();
  });
});

describe("FilesSection workspaces", () => {
  beforeEach(() => {
    resetFileRouting();
    localStorage.clear();
    __resetProjectsForTests();
    seedAliases();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  test("lists the server's workspaces under their local aliases", async () => {
    stubProjects();
    render(<FilesSection />);

    const docs = await screen.findByTestId("workspace-project-1");
    expect(docs.textContent).toContain("Docs");
    expect(docs.textContent).toContain("/srv/docs");
  });

  test("adds a workspace: registers the path and joins the list", async () => {
    const calls = stubProjects();
    render(<FilesSection />);
    await screen.findByTestId("workspace-project-1");

    fireEvent.change(screen.getByLabelText("Alias"), {
      target: { value: "Other" },
    });
    fireEvent.change(screen.getByLabelText("Path"), {
      target: { value: "/srv/other" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));

    const added = await screen.findByTestId("workspace-project-2");
    expect(added.textContent).toContain("Other");
    expect(added.textContent).toContain("/srv/other");
    const post = calls.find((call) => call.method === "POST");
    expect(post?.url).toBe("/api/projects");
    expect(JSON.parse(post?.body ?? "{}")).toEqual({ path: "/srv/other" });
    expect(projectsApi.projects.map((project) => project.alias)).toEqual([
      "Core",
      "Docs",
      "Other",
    ]);
  });

  test("a refused addition shows the server's reason and adds no workspace", async () => {
    stubProjects({
      registerStatus: 403,
      registerBody: {
        error: "permission_denied",
        message: "The path is outside the permitted parent.",
      },
    });
    render(<FilesSection />);
    await screen.findByTestId("workspace-project-1");

    fireEvent.change(screen.getByLabelText("Path"), {
      target: { value: "/etc" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Add workspace" }));

    expect((await screen.findByRole("alert")).textContent).toBe(
      "The path is outside the permitted parent.",
    );
    expect(screen.queryByText("/etc")).toBeNull();
    expect(projectsApi.projects).toHaveLength(2);
  });

  test("renaming changes the alias and leaves the path alone", async () => {
    stubProjects();
    render(<FilesSection />);
    await screen.findByTestId("workspace-project-1");

    fireEvent.click(screen.getByRole("button", { name: "Rename Docs" }));
    fireEvent.change(screen.getByLabelText("Alias for Docs"), {
      target: { value: "Handbook" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    const docs = screen.getByTestId("workspace-project-1");
    expect(docs.textContent).toContain("Handbook");
    expect(docs.textContent).toContain("/srv/docs");
    expect(projectsApi.projects[1].alias).toBe("Handbook");
  });

  test("removing a workspace unregisters it and drops it from the list", async () => {
    const calls = stubProjects();
    render(<FilesSection />);
    await screen.findByTestId("workspace-project-1");

    fireEvent.click(screen.getByRole("button", { name: "Remove Docs" }));

    await waitFor(() =>
      expect(screen.queryByTestId("workspace-project-1")).toBeNull(),
    );
    expect(
      calls.some(
        (call) =>
          call.method === "DELETE" && call.url === "/api/projects/project-1",
      ),
    ).toBe(true);
    expect(projectsApi.projects.map((project) => project.id)).toEqual([
      "default",
    ]);
  });
});
