import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { projectsApi } from "../../../projects/ProjectsController";
import { __resetProjectsForTests } from "../../../projects/projectsStore";
import { WorkspacePanel } from "../WorkspacePanel";

vi.mock("../../../dock/sessionActions", () => ({
  openTerminalSession: vi.fn(),
  dropTerminalSession: vi.fn(),
}));
vi.mock("../../../settings/settingsIntents", () => ({
  requestSettingsOpen: vi.fn(),
}));

import { requestSettingsOpen } from "../../../settings/settingsIntents";

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

interface ServerSession {
  name: string;
  state: "running" | "paused";
  connections: number;
  created_at: number;
  project: string | null;
}

interface ServerStub {
  /** Every request the panel made: method, URL, body. */
  readonly calls: Array<{ method: string; url: string; body?: string }>;
  /** The listing the server answers with; null answers 404 (an old server). */
  projects: Array<{ id: string; path: string; default: boolean }> | null;
  /** The status a registration answers with. */
  registerStatus: number;
  registerBody: unknown;
  /** The sessions the server lists. */
  sessions: ServerSession[];
  /** The status a session creation answers with. */
  createStatus: number;
  createBody: unknown;
}

const now = () => Math.floor(Date.now() / 1000);

function stubServer(overrides: Partial<ServerStub> = {}): ServerStub {
  const stub: ServerStub = {
    calls: [],
    projects: [
      { id: "default", path: "/srv/project", default: true },
      { id: "project-1", path: "/srv/docs", default: false },
    ],
    registerStatus: 201,
    registerBody: { id: "project-2", path: "/srv/other", default: false },
    sessions: [],
    createStatus: 201,
    createBody: { name: "fresh", state: "running", created_at: 0 },
    ...overrides,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      stub.calls.push({
        method,
        url,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      if (url.startsWith("/api/projects") && method === "GET") {
        return stub.projects === null
          ? json({ message: "not found" }, 404)
          : json({ projects: stub.projects, defaultId: "default" });
      }
      if (url.startsWith("/api/projects") && method === "POST") {
        return json(stub.registerBody, stub.registerStatus);
      }
      if (url.startsWith("/api/projects/") && method === "DELETE") {
        return new Response(null, { status: 204 });
      }
      if (url.startsWith("/api/files/root")) {
        return json({ path: "/srv/project" });
      }
      if (url.startsWith("/api/sessions/") && method === "DELETE") {
        return json({ status: "ok" });
      }
      if (url.startsWith("/api/sessions") && method === "GET") {
        return json({ sessions: stub.sessions });
      }
      if (url.startsWith("/api/sessions") && method === "POST") {
        if (stub.createStatus < 400) {
          // The server owns the session: it joins the listing the panel
          // polls, under the project the request named.
          const body = JSON.parse(String(init?.body ?? "{}")) as {
            name?: string;
            project?: string;
          };
          stub.sessions = [
            ...stub.sessions,
            {
              name: body.name ?? "fresh",
              state: "running",
              connections: 0,
              created_at: now(),
              project: body.project ?? null,
            },
          ];
        }
        return json(stub.createBody, stub.createStatus);
      }
      return json({}, 404);
    }),
  );
  return stub;
}

/** The group header's choose control, by project alias. */
function groupOf(alias: string): HTMLElement {
  const tree = screen.getByRole("tree", { name: "Projects" });
  return within(tree).getByText(alias).closest("button") as HTMLElement;
}

/** The device-local list the client already knows: aliases the server has
 * no say over, and the groups the panel starts expanded. */
function seedProjects(collapsed: string[] = []) {
  localStorage.setItem(
    "ttyd-projects",
    JSON.stringify({
      projects: [
        { id: "default", alias: "Core", path: "/srv/project" },
        { id: "project-1", alias: "Docs", path: "/srv/docs" },
      ],
      activeId: "default",
      collapsed,
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  __resetProjectsForTests();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WorkspacePanel", () => {
  test("lists each project with its alias and path and marks the active one", async () => {
    seedProjects();
    stubServer();

    render(<WorkspacePanel />);

    expect(await screen.findByRole("heading", { name: "Core" })).toBeTruthy();
    expect(screen.getByText("/srv/project")).toBeTruthy();
    expect(groupOf("Docs")).toBeTruthy();
    expect(screen.getByText("/srv/docs")).toBeTruthy();

    expect(groupOf("Core").getAttribute("aria-current")).toBe("true");
    expect(groupOf("Docs").getAttribute("aria-current")).toBeNull();
  });

  test("groups every session under the project that owns it", async () => {
    seedProjects();
    stubServer({
      sessions: [
        {
          name: "core-shell",
          state: "running",
          connections: 1,
          created_at: now(),
          project: "default",
        },
        {
          name: "docs-shell",
          state: "paused",
          connections: 0,
          created_at: now(),
          project: "project-1",
        },
      ],
    });

    render(<WorkspacePanel />);

    const core = await screen.findByRole("group", { name: "Sessions in Core" });
    expect(within(core).getByText("core-shell")).toBeTruthy();
    expect(within(core).queryByText("docs-shell")).toBeNull();

    const docs = screen.getByRole("group", { name: "Sessions in Docs" });
    expect(within(docs).getByText("docs-shell")).toBeTruthy();
  });

  test("lists a session that owns no project in the trailing group", async () => {
    seedProjects();
    stubServer({
      sessions: [
        {
          name: "loose-shell",
          state: "running",
          connections: 0,
          created_at: now(),
          project: null,
        },
      ],
    });

    render(<WorkspacePanel />);

    const trailing = await screen.findByRole("group", {
      name: "Sessions with no project",
    });
    expect(within(trailing).getByText("loose-shell")).toBeTruthy();
    // The trailing group's session keeps the actions any session row offers.
    expect(
      within(trailing).getByRole("button", {
        name: "Delete session loose-shell",
      }),
    ).toBeTruthy();
  });

  test("a project that owns no session shows an empty place under its row", async () => {
    seedProjects();
    stubServer({ sessions: [] });

    render(<WorkspacePanel />);

    expect(await screen.findByRole("heading", { name: "Core" })).toBeTruthy();
    const core = screen.getByRole("group", { name: "Sessions in Core" });
    expect(within(core).getByText("No sessions")).toBeTruthy();
  });

  test("renders workspaces and sessions as a two-level tree", async () => {
    seedProjects();
    stubServer({
      sessions: [
        {
          name: "core-shell",
          state: "running",
          connections: 0,
          created_at: now(),
          project: "default",
        },
        {
          name: "loose-shell",
          state: "running",
          connections: 0,
          created_at: now(),
          project: null,
        },
      ],
    });

    render(<WorkspacePanel />);
    await screen.findByText("core-shell");

    const tree = screen.getByRole("tree", { name: "Projects" });
    const items = within(tree).getAllByRole("treeitem");
    const itemContaining = (text: string) =>
      items.find((item) => within(item).queryByText(text)) as HTMLElement;
    const core = itemContaining("Core");
    expect(core.getAttribute("aria-level")).toBe("1");
    expect(core.getAttribute("aria-expanded")).toBe("true");
    expect(core.getAttribute("aria-selected")).toBe("true");

    // Sessions sit one level under their workspace, inside its group.
    expect(
      within(screen.getByRole("group", { name: "Sessions in Core" })).getByRole(
        "treeitem",
      ),
    ).toBe(itemContaining("core-shell"));
    expect(itemContaining("core-shell").getAttribute("aria-level")).toBe("2");

    expect(itemContaining("No project").getAttribute("aria-level")).toBe("1");
    expect(itemContaining("loose-shell").getAttribute("aria-level")).toBe("2");
  });

  test("arrow keys walk the rows and Left and Right fold a workspace", async () => {
    seedProjects(["project-1"]);
    stubServer({
      sessions: [
        {
          name: "core-shell",
          state: "running",
          connections: 0,
          created_at: now(),
          project: "default",
        },
      ],
    });

    render(<WorkspacePanel />);
    await screen.findByText("core-shell");

    const tree = screen.getByRole("tree", { name: "Projects" });
    const row = (text: string) =>
      within(tree)
        .getAllByRole("treeitem")
        .find((item) => within(item).queryByText(text)) as HTMLElement;

    // One tab stop for the whole tree, on its first row.
    expect(row("Core").tabIndex).toBe(0);
    expect(row("core-shell").tabIndex).toBe(-1);

    row("Core").focus();
    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("core-shell"));
    expect(row("core-shell").tabIndex).toBe(0);
    expect(row("Core").tabIndex).toBe(-1);

    fireEvent.keyDown(tree, { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("Docs"));

    expect(row("Docs").getAttribute("aria-expanded")).toBe("false");
    fireEvent.keyDown(tree, { key: "ArrowRight" });
    expect(row("Docs").getAttribute("aria-expanded")).toBe("true");
    expect(
      screen.getByRole("group", { name: "Sessions in Docs" }),
    ).toBeTruthy();

    fireEvent.keyDown(tree, { key: "ArrowLeft" });
    expect(row("Docs").getAttribute("aria-expanded")).toBe("false");
    expect(
      screen.queryByRole("group", { name: "Sessions in Docs" }),
    ).toBeNull();
  });

  test("the header's manage button opens Settings on the Files section", async () => {
    seedProjects();
    stubServer();
    render(<WorkspacePanel />);
    await screen.findByText("Docs");

    fireEvent.click(screen.getByRole("button", { name: "Manage workspaces" }));

    expect(requestSettingsOpen).toHaveBeenCalledWith("files");
    // Adding, aliasing and removing a workspace live there, not in the panel.
    expect(screen.queryByRole("button", { name: "Rename Docs" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove Docs" })).toBeNull();
  });

  test("choosing a project makes it the active one", async () => {
    seedProjects();
    stubServer();
    render(<WorkspacePanel />);
    await screen.findByText("Docs");

    fireEvent.click(groupOf("Docs"));

    await waitFor(() =>
      expect(groupOf("Docs").getAttribute("aria-current")).toBe("true"),
    );
    expect(screen.getByRole("heading", { name: "Docs" })).toBeTruthy();
    expect(projectsApi.activeId).toBe("project-1");
    expect(groupOf("Core").getAttribute("aria-current")).toBeNull();
  });

  test("starting a session in a project creates it there and groups it", async () => {
    seedProjects();
    const server = stubServer();
    render(<WorkspacePanel />);
    await screen.findByText("Docs");

    fireEvent.click(
      screen.getByRole("button", { name: "New session in Docs" }),
    );
    fireEvent.change(screen.getByLabelText("Session name in Docs"), {
      target: { value: "docs-work" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    const docs = await screen.findByRole("group", { name: "Sessions in Docs" });
    expect(within(docs).getByText("docs-work")).toBeTruthy();
    const post = server.calls.find(
      (call) => call.method === "POST" && call.url.startsWith("/api/sessions"),
    );
    expect(JSON.parse(post?.body ?? "{}")).toEqual({
      name: "docs-work",
      project: "project-1",
      cwd: "",
    });
  });

  test("a refused start shows the server's reason and adds no session", async () => {
    seedProjects();
    stubServer({
      createStatus: 409,
      createBody: {
        error: "session_exists",
        message: "A session with that name already exists.",
      },
    });
    render(<WorkspacePanel />);
    await screen.findByText("Docs");

    fireEvent.click(
      screen.getByRole("button", { name: "New session in Docs" }),
    );
    fireEvent.change(screen.getByLabelText("Session name in Docs"), {
      target: { value: "taken" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("A session with that name already exists.");
    expect(screen.queryByText("taken")).toBeNull();
  });

  test("a session's delete action is reachable and deletes the session", async () => {
    seedProjects();
    const server = stubServer({
      sessions: [
        {
          name: "core-shell",
          state: "running",
          connections: 0,
          created_at: now(),
          project: "default",
        },
      ],
    });
    render(<WorkspacePanel />);
    await screen.findByText("core-shell");

    fireEvent.click(
      screen.getByRole("button", { name: "Delete session core-shell" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));

    await waitFor(() =>
      expect(
        server.calls.some(
          (call) =>
            call.method === "DELETE" && call.url === "/api/sessions/core-shell",
        ),
      ).toBe(true),
    );
  });

  test("collapsing a group hides its sessions and persists the choice", async () => {
    seedProjects();
    stubServer({
      sessions: [
        {
          name: "docs-shell",
          state: "running",
          connections: 0,
          created_at: now(),
          project: "project-1",
        },
      ],
    });
    render(<WorkspacePanel />);
    await screen.findByText("docs-shell");

    fireEvent.click(screen.getByRole("button", { name: "Collapse Docs" }));

    expect(screen.queryByText("docs-shell")).toBeNull();
    expect(
      JSON.parse(localStorage.getItem("ttyd-projects") ?? "{}").collapsed,
    ).toEqual(["project-1"]);
    expect(screen.getByRole("button", { name: "Expand Docs" })).toBeTruthy();
  });

  test("an older server falls back to the default project", async () => {
    stubServer({ projects: null });

    render(<WorkspacePanel />);

    expect(
      await screen.findByRole("heading", { name: "project" }),
    ).toBeTruthy();
    expect(screen.getByText("/srv/project")).toBeTruthy();
    expect(screen.queryByText("Docs")).toBeNull();
  });
});
