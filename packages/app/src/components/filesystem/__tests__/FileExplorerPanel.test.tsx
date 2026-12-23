import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

const h = vi.hoisted(() => {
  const hubs: Array<{ project: string; path: string; closed: boolean }> = [];
  return {
    hubs,
    WatchHub: class {
      closed = false;
      constructor(
        readonly project: string,
        readonly path: string,
      ) {
        hubs.push(
          this as unknown as {
            project: string;
            path: string;
            closed: boolean;
          },
        );
      }
      start(): void {}
      close(): void {
        this.closed = true;
      }
    },
    createUntitledNotebook: vi.fn(),
    openSurface: vi.fn(),
    closeInstance: vi.fn(),
    activateSidebarPanel: vi.fn(),
  };
});

// The watch stream is an EventSource hub; jsdom has none.
vi.mock("../WatchHub", () => ({ WatchHub: h.WatchHub }));
// Notebook creation rides the FileStorage port (token bootstrap + upload);
// the panel test only cares which folder it targets and what opens.
vi.mock("../../notebook/newNotebook", () => ({
  createUntitledNotebook: h.createUntitledNotebook,
}));
// Surface zoning is dock-wide state; the panel only calls openSurface.
vi.mock("../../../dock/controller/SurfaceZonesController", () => ({
  openSurface: h.openSurface,
  closeInstance: h.closeInstance,
}));
// Keep the real sidebar registry module but spy on activation requests.
vi.mock("../../../dock/sidebarActions", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  activateSidebarPanel: h.activateSidebarPanel,
}));

import {
  __resetActiveSessionForTests,
  activeSessionApi,
} from "../../../dock/controller/ActiveSessionController";
import {
  NOTEBOOK_SURFACE_ID,
  TERMINAL_SURFACE_ID,
} from "../../../dock/surface/surfaceInstances";
import {
  __resetSearchScopeForTests,
  consumePendingSearchScope,
} from "../../../files/searchScope";
import {
  __installThemeCatalogForTests,
  __resetThemeCatalogForTests,
} from "../../../models/ThemeCatalogModel";
import { projectsApi } from "../../../projects/ProjectsController";
import { __resetProjectsForTests } from "../../../projects/projectsStore";
import { testThemeCatalog } from "../../../testkit/themeCatalog";
import { setIconTheme } from "../../../theme";
import { FileExplorerPanel } from "../FileExplorerPanel";

/** The banner names the active project the cwd lies outside of. */
const BANNER = "Current cwd is outside Workspace";

type Entry = { name: string; path: string; type: "file" | "directory" };

const entriesByPath = new Map<string, Entry[]>();
/** A project's own tree, keyed by project id; absent reads the shared map. */
const projectTrees = new Map<string, Map<string, Entry[]>>();
const navigationByCwd = new Map<string, unknown>();
const requests = {
  navigation: [] as string[],
  tree: [] as string[],
  /** The project each navigation / tree request named. */
  navigationProjects: [] as string[],
  treeProjects: [] as string[],
  uploads: [] as Array<{
    path: string;
    ifNoneMatch?: string;
    mkdir: string | null;
  }>,
  mkdirs: [] as string[],
  renames: [] as Array<{ project: string; path: string; newPath: string }>,
  deletes: [] as Array<{ path: string; recursive: string | null }>,
  sessions: [] as Array<Record<string, unknown>>,
};
/** Injected endpoint failures, keyed `${method} ${pathname}`. */
const failures = new Map<string, { status: number; body?: unknown }>();
/** Tree paths whose load fails (for error-sentinel rows). */
const failTreePaths = new Set<string>();
/** Tree paths that answer with a next cursor (for load-more sentinels). */
const cursorsByPath = new Map<string, string>();

const writeTextMock = vi.fn(async () => {});

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// --- a miniature workspace server over the fixture map -------------------

function parentOf(path: string): string {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function findEntry(path: string): Entry | undefined {
  return (entriesByPath.get(parentOf(path)) ?? []).find(
    (entry) => entry.path === path,
  );
}

function addEntry(path: string, type: "file" | "directory"): void {
  const siblings = entriesByPath.get(parentOf(path));
  if (!siblings || siblings.some((entry) => entry.path === path)) return;
  siblings.push({ name: path.split("/").pop() ?? path, path, type });
  if (type === "directory") entriesByPath.set(path, []);
}

function removeSubtree(path: string): void {
  const siblings = entriesByPath.get(parentOf(path));
  if (siblings) {
    const index = siblings.findIndex((entry) => entry.path === path);
    if (index >= 0) siblings.splice(index, 1);
  }
  for (const key of [...entriesByPath.keys()]) {
    if (key === path || key.startsWith(`${path}/`)) entriesByPath.delete(key);
  }
}

function moveEntry(oldPath: string, newPath: string): void {
  const entry = findEntry(oldPath);
  if (!entry) return;
  entry.name = newPath.split("/").pop() ?? newPath;
  entry.path = newPath;
  for (const key of [...entriesByPath.keys()]) {
    if (key === oldPath || key.startsWith(`${oldPath}/`)) {
      const children = entriesByPath.get(key) ?? [];
      for (const child of children) {
        child.path = `${newPath}${child.path.slice(oldPath.length)}`;
      }
      entriesByPath.delete(key);
      entriesByPath.set(`${newPath}${key.slice(oldPath.length)}`, children);
    }
  }
}

const fetchMock = vi.fn(
  async (input: RequestInfo | URL, init?: RequestInit) => {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const url = new URL(raw, "http://localhost");
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.pathname === "/api/files/navigation") {
      const cwd = url.searchParams.get("cwd") ?? "";
      requests.navigation.push(cwd);
      requests.navigationProjects.push(url.searchParams.get("project") ?? "");
      // Unmapped cwds resolve outside the workspace, like the real resolver.
      return jsonResponse(
        navigationByCwd.get(cwd) ?? { state: "outsideWorkspace" },
      );
    }
    if (url.pathname === "/api/files/tree") {
      const path = url.searchParams.get("path") ?? "";
      const project = url.searchParams.get("project") ?? "";
      requests.tree.push(path);
      requests.treeProjects.push(project);
      if (failTreePaths.has(path)) {
        return jsonResponse(
          { error: "io", message: "Directory read failed", path },
          500,
        );
      }
      const tree = projectTrees.get(project) ?? entriesByPath;
      const entries = (tree.get(path) ?? []).map((entry) => ({
        ...entry,
        mtime: "2026-01-01T00:00:00Z",
      }));
      const nextCursor = cursorsByPath.get(path);
      return jsonResponse({
        path,
        entries,
        ...(nextCursor ? { nextCursor } : {}),
      });
    }
    if (url.pathname === "/api/files/upload" && method === "POST") {
      const path = url.searchParams.get("path") ?? "";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.uploads.push({
        path,
        ifNoneMatch: headers["If-None-Match"],
        mkdir: url.searchParams.get("mkdir"),
      });
      const failure = failures.get("POST /api/files/upload");
      if (failure) return jsonResponse(failure.body ?? {}, failure.status);
      if (findEntry(path) && headers["If-None-Match"] === "*") {
        return jsonResponse(
          { error: "conflict", message: "File exists", path },
          409,
        );
      }
      addEntry(path, "file");
      return jsonResponse({
        path,
        size: 0,
        mtime: "2026-01-01T00:00:00Z",
        etag: "sha256:new",
      });
    }
    if (url.pathname === "/api/files/mkdir" && method === "POST") {
      const path = url.searchParams.get("path") ?? "";
      requests.mkdirs.push(path);
      const failure = failures.get("POST /api/files/mkdir");
      if (failure) return jsonResponse(failure.body ?? {}, failure.status);
      if (findEntry(path)) {
        return jsonResponse(
          { error: "conflict", message: "Directory exists", path },
          409,
        );
      }
      addEntry(path, "directory");
      return jsonResponse({ path });
    }
    if (url.pathname === "/api/files/rename" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as {
        project: string;
        path: string;
        newPath: string;
      };
      requests.renames.push(body);
      const failure = failures.get("POST /api/files/rename");
      if (failure) return jsonResponse(failure.body ?? {}, failure.status);
      if (!findEntry(body.path)) {
        return jsonResponse(
          { error: "not_found", message: "Missing source", path: body.path },
          404,
        );
      }
      if (findEntry(body.newPath)) {
        return jsonResponse(
          {
            error: "conflict",
            message: "Destination exists",
            path: body.newPath,
          },
          409,
        );
      }
      moveEntry(body.path, body.newPath);
      return jsonResponse({ path: body.newPath });
    }
    if (url.pathname === "/api/files/text" && method === "DELETE") {
      const path = url.searchParams.get("path") ?? "";
      const recursive = url.searchParams.get("recursive");
      requests.deletes.push({ path, recursive });
      const failure = failures.get("DELETE /api/files/text");
      if (failure) return jsonResponse(failure.body ?? {}, failure.status);
      const entry = findEntry(path);
      if (!entry) {
        return jsonResponse(
          { error: "not_found", message: "Missing path", path },
          404,
        );
      }
      if (
        entry.type === "directory" &&
        recursive !== "1" &&
        recursive !== "true"
      ) {
        return jsonResponse(
          { error: "path_not_file", message: "Not a file", path },
          400,
        );
      }
      removeSubtree(path);
      return jsonResponse({ path });
    }
    if (url.pathname === "/api/sessions" && method === "POST") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      requests.sessions.push(body);
      const failure = failures.get("POST /api/sessions");
      if (failure) return jsonResponse(failure.body ?? {}, failure.status);
      return jsonResponse({ name: body.name }, 201);
    }
    return jsonResponse({ error: "not_found", message: "unmocked" }, 404);
  },
);

function activate(sessionId: string, cwd: string): void {
  act(() => {
    activeSessionApi.activateSession(sessionId);
    activeSessionApi.publishCwd(sessionId, cwd);
  });
}

// --- tree/menu interaction helpers ---------------------------------------

function rowFor(path: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-path="${path}"]`);
  if (!row) throw new Error(`tree row not found: ${path}`);
  return row;
}

async function openRowMenu(path: string): Promise<HTMLElement> {
  fireEvent.contextMenu(rowFor(path));
  return waitFor(() => {
    const menu = document.querySelector('[data-slot="file-tree-row-menu"]');
    if (!menu) throw new Error("row context menu not open");
    return menu as HTMLElement;
  });
}

function menuItems(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>('[role="menuitem"]')];
}

function menuLabels(menu: HTMLElement): string[] {
  return menuItems(menu).map((item) => item.textContent ?? "");
}

async function clickMenuItem(menu: HTMLElement, label: string): Promise<void> {
  const item = menuItems(menu).find((el) => el.textContent === label);
  if (!item) throw new Error(`menu item "${label}" missing`);
  fireEvent.click(item);
}

function editRowInput(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>(
    '[data-slot="file-tree-edit-row"] input',
  );
  if (!input) throw new Error("editing row not open");
  return input;
}

function editRowError(): string | null {
  return (
    document.querySelector('[data-slot="file-tree-edit-row-error"]')
      ?.textContent ?? null
  );
}

async function expandFolder(path: string): Promise<void> {
  fireEvent.click(rowFor(path));
  await waitFor(() =>
    expect(rowFor(path).getAttribute("aria-expanded")).toBe("true"),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetActiveSessionForTests();
  __resetSearchScopeForTests();
  // The panel acts on the active project; the fixture names it, so the
  // outside-cwd banner has a project to name.
  localStorage.clear();
  __resetProjectsForTests();
  projectsApi.addProject({
    id: "default",
    alias: "Workspace",
    path: "/srv/project",
  });
  projectsApi.chooseProject("default");
  requests.navigation.length = 0;
  requests.tree.length = 0;
  requests.navigationProjects.length = 0;
  requests.treeProjects.length = 0;
  projectTrees.clear();
  requests.uploads.length = 0;
  requests.mkdirs.length = 0;
  requests.renames.length = 0;
  requests.deletes.length = 0;
  requests.sessions.length = 0;
  failures.clear();
  failTreePaths.clear();
  cursorsByPath.clear();
  h.hubs.length = 0;
  entriesByPath.clear();
  navigationByCwd.clear();

  entriesByPath.set("", [
    { name: "README.md", path: "README.md", type: "file" },
    { name: "docs", path: "docs", type: "directory" },
    { name: "src", path: "src", type: "directory" },
  ]);
  entriesByPath.set("src", [
    { name: "alpha.ts", path: "src/alpha.ts", type: "file" },
    { name: "app", path: "src/app", type: "directory" },
  ]);
  entriesByPath.set("src/app", [
    { name: "deep.ts", path: "src/app/deep.ts", type: "file" },
  ]);
  entriesByPath.set("docs", [
    { name: "guide.md", path: "docs/guide.md", type: "file" },
    { name: "plans", path: "docs/plans", type: "directory" },
  ]);
  entriesByPath.set("docs/plans", [
    { name: "roadmap.md", path: "docs/plans/roadmap.md", type: "file" },
  ]);
  navigationByCwd.set("/workspace", { state: "workspaceRoot", path: "" });
  navigationByCwd.set("/workspace/src", {
    state: "inWorkspace",
    path: "src",
  });
  navigationByCwd.set("/workspace/docs", {
    state: "inWorkspace",
    path: "docs",
  });
  navigationByCwd.set("/tmp/outside", { state: "outsideWorkspace" });
  // Copy-path matrix fixtures (design D7, lead ruling b).
  navigationByCwd.set("/srv/project", { state: "workspaceRoot", path: "" });
  navigationByCwd.set("/srv/project/", { state: "workspaceRoot", path: "" });
  navigationByCwd.set("/srv/project/src", {
    state: "inWorkspace",
    path: "src",
  });
  navigationByCwd.set("/weird", { state: "inWorkspace", path: "src" });

  vi.stubGlobal("fetch", fetchMock);
  // The panel's clipboard write goes through the async clipboard when present.
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText: writeTextMock },
    configurable: true,
  });
  // The icon-theme catalog is ready with the test fixture by default.
  __installThemeCatalogForTests(testThemeCatalog());
  setIconTheme("webstorm");
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  __resetThemeCatalogForTests();
  __resetProjectsForTests();
  delete (navigator as { clipboard?: unknown }).clipboard;
});

describe("file explorer navigation root", () => {
  test("roots the tree at the active session cwd and drops the previous root", async () => {
    render(<FileExplorerPanel />);

    // No active cwd on open: the configured workspace root, no banner.
    await waitFor(() => expect(requests.tree[0]).toBe(""));
    expect(screen.queryByText(BANNER)).toBeNull();

    activate("s1", "/workspace/src");

    await waitFor(() => expect(requests.tree).toContain("src"));
    expect(requests.navigation).toContain("/workspace/src");
    await screen.findByText("alpha.ts");
    expect(screen.queryByText("README.md")).toBeNull();
    expect(screen.queryByText(BANNER)).toBeNull();

    // The watch stream follows the same navigation root; the prior one closed.
    expect(h.hubs.map((hub) => hub.path)).toEqual(["", "src"]);
    expect(h.hubs[0]?.closed).toBe(true);
  });

  test("keeps the workspace root and shows the banner for an outside cwd", async () => {
    render(<FileExplorerPanel />);
    await waitFor(() => expect(requests.tree).toEqual([""]));

    activate("s2", "/tmp/outside");

    await screen.findByText(BANNER);
    expect(requests.navigation).toContain("/tmp/outside");
    // The outside path never becomes a tree or watch request path.
    expect(requests.tree).not.toContain("/tmp/outside");
    expect(requests.tree.at(-1)).toBe("");
    expect(h.hubs.map((hub) => hub.path).every((path) => path === "")).toBe(
      true,
    );
    await screen.findByText("README.md");
  });

  test("switching sessions re-roots, and deleting the active one returns to the workspace root", async () => {
    render(<FileExplorerPanel />);

    activate("s1", "/workspace/src");
    await screen.findByText("alpha.ts");

    activate("s2", "/workspace/docs");
    await screen.findByText("guide.md");
    // Cached entries from the previous root are gone, not merged.
    expect(screen.queryByText("alpha.ts")).toBeNull();

    act(() => {
      activeSessionApi.deleteSession("s2");
    });

    await screen.findByText("README.md");
    expect(requests.tree.at(-1)).toBe("");
    expect(screen.queryByText(BANNER)).toBeNull();
  });

  test("an inactive session's cwd does not re-root the explorer", async () => {
    render(<FileExplorerPanel />);

    activate("s1", "/workspace/src");
    await screen.findByText("alpha.ts");
    const treeBefore = [...requests.tree];

    act(() => {
      activeSessionApi.publishCwd("s-inactive", "/workspace/docs");
    });

    expect(activeSessionApi.cwdBySession.get("s-inactive")).toBe(
      "/workspace/docs",
    );
    expect(requests.tree).toEqual(treeBefore);
    expect(screen.queryByText("guide.md")).toBeNull();
    await screen.findByText("alpha.ts");
  });

  test("a malformed resolver response surfaces an error instead of silently rooting", async () => {
    render(<FileExplorerPanel />);
    navigationByCwd.set("/workspace/broken", { state: "unknown" });

    activate("s3", "/workspace/broken");

    await screen.findByText("File navigation response is malformed.");
  });
});

describe("folder context menu (4.1)", () => {
  test("right-clicking a folder lists all eight actions in order", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");

    expect(menuLabels(menu)).toEqual([
      "New File",
      "New Folder",
      "New Notebook",
      "Open With...",
      "Copy Path",
      "Find in Folder...",
      "Rename",
      "Delete Permanently",
    ]);
  });


  test("file rows keep their existing menu", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("README.md");

    expect(menuLabels(menu)).toEqual(["Open", "Open as notebook", "Download"]);
  });

  test("the load-more sentinel keeps its single action", async () => {
    cursorsByPath.set("", "next");
    render(<FileExplorerPanel />);
    // The row's label appears twice (row text + its icon-less hover button),
    // so wait on the sentinel row itself.
    await waitFor(() => expect(rowFor("!ttyx-load-more:")).not.toBeNull());

    const menu = await openRowMenu("!ttyx-load-more:");

    expect(menuLabels(menu)).toEqual(["Load more"]);
  });

  test("the error sentinel keeps its single Retry action", async () => {
    failTreePaths.add("");
    render(<FileExplorerPanel />);
    await screen.findByText("Directory read failed");

    const menu = await openRowMenu("!ttyx-error:");

    expect(menuLabels(menu)).toEqual(["Retry"]);
  });
});

describe("inline creation (4.2)", () => {
  test("New File expands the folder, suggests untitled.txt, creates create-only, and selects", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New File");

    const input = await waitFor(() => editRowInput());
    expect(input.value).toBe("untitled.txt");
    // The folder was expanded and loaded before the row opened.
    await waitFor(() =>
      expect(rowFor("docs").getAttribute("aria-expanded")).toBe("true"),
    );
    await waitFor(() => expect(requests.tree).toContain("docs"));

    fireEvent.change(input, { target: { value: "notes.md" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(requests.uploads).toEqual([
        { path: "docs/notes.md", ifNoneMatch: "*", mkdir: null },
      ]),
    );
    await waitFor(() =>
      expect(rowFor("docs/notes.md").getAttribute("aria-selected")).toBe(
        "true",
      ),
    );
    expect(
      document.querySelector('[data-slot="file-tree-edit-row"]'),
    ).toBeNull();
  });

  test("New Folder suggests untitled-folder and creates through mkdir", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New Folder");

    const input = await waitFor(() => editRowInput());
    expect(input.value).toBe("untitled-folder");

    fireEvent.change(input, { target: { value: "specs" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(requests.mkdirs).toEqual(["docs/specs"]));
    await waitFor(() =>
      expect(rowFor("docs/specs").getAttribute("aria-selected")).toBe("true"),
    );
  });

  test("Escape cancels without creating anything", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New File");
    const input = await waitFor(() => editRowInput());

    fireEvent.keyDown(input, { key: "Escape" });

    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="file-tree-edit-row"]'),
      ).toBeNull(),
    );
    expect(requests.uploads).toEqual([]);
    expect(requests.mkdirs).toEqual([]);
  });

  test("a genuine blur cancels without creating anything", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New Folder");
    const input = await waitFor(() => editRowInput());

    // Kit mount-grace contract: the FIRST blur within 150ms of mount is the
    // menu-close focus-restore artifact — the row absorbs it with a one-shot
    // refocus instead of cancelling. A genuine cancel is a second blur (this
    // suite runs real timers, so the second blur is the deterministic route).
    fireEvent.blur(input);
    expect(
      document.querySelector('[data-slot="file-tree-edit-row"]'),
    ).not.toBeNull();

    fireEvent.blur(input);

    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="file-tree-edit-row"]'),
      ).toBeNull(),
    );
    expect(requests.mkdirs).toEqual([]);
  });

  test("a server conflict keeps the row open with the error, and a retry can commit", async () => {
    failures.set("POST /api/files/upload", {
      status: 409,
      body: { error: "conflict", message: "File exists" },
    });
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New File");
    const input = await waitFor(() => editRowInput());
    fireEvent.change(input, { target: { value: "fresh.md" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(editRowError()).toBe("File exists"));
    expect(
      document.querySelector('[data-slot="file-tree-edit-row"] input'),
    ).not.toBeNull();

    // The committed guard resets with the error, so Enter retries.
    failures.clear();
    fireEvent.keyDown(editRowInput(), { key: "Enter" });
    await waitFor(() => expect(rowFor("docs/fresh.md")).not.toBeNull());
    expect(
      document.querySelector('[data-slot="file-tree-edit-row"]'),
    ).toBeNull();
  });

  test("a loaded sibling name is rejected client-side without a request", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New File");
    const input = await waitFor(() => editRowInput());
    await screen.findByText("guide.md"); // the parent's entries are loaded

    fireEvent.change(input, { target: { value: "guide.md" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(editRowError()).toBe('"guide.md" already exists in this folder.'),
    );
    expect(requests.uploads).toEqual([]);
  });

  test("the sibling check is case-sensitive: a differently-cased name goes to the server", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New File");
    const input = await waitFor(() => editRowInput());
    await screen.findByText("guide.md");

    fireEvent.change(input, { target: { value: "GUIDE.MD" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(requests.uploads).toHaveLength(1));
    expect(editRowError()).toBeNull();
  });

  test('names containing "/" or "\\" are rejected client-side', async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New File");
    const input = await waitFor(() => editRowInput());

    fireEvent.change(input, { target: { value: "a/b" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(editRowError()).toBe('Name cannot contain "/" or "\\".'),
    );

    fireEvent.change(input, { target: { value: "a\\b" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() =>
      expect(editRowError()).toBe('Name cannot contain "/" or "\\".'),
    );
    expect(requests.uploads).toEqual([]);
  });
});

describe("inline rename (4.3)", () => {
  test("rename success carries expansion and selection to the new path", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");
    await expandFolder("docs");
    await screen.findByText("guide.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Rename");

    const input = await waitFor(() => editRowInput());
    expect(input.value).toBe("docs");

    fireEvent.change(input, { target: { value: "documentation" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(requests.renames).toEqual([
        { project: "default", path: "docs", newPath: "documentation" },
      ]),
    );
    await waitFor(() =>
      expect(rowFor("documentation").getAttribute("aria-selected")).toBe(
        "true",
      ),
    );
    // Expansion carried over: the renamed folder re-loaded its children.
    expect(rowFor("documentation").getAttribute("aria-expanded")).toBe("true");
    await waitFor(() => expect(requests.tree).toContain("documentation"));
    await waitFor(() =>
      expect(document.querySelector('[data-path="docs"]')).toBeNull(),
    );
    await screen.findByText("guide.md");
    // The parent was force-reloaded after the rename.
    expect(requests.tree.filter((path) => path === "").length).toBeGreaterThan(
      1,
    );
  });

  test("a rename conflict keeps the row open with the server error", async () => {
    failures.set("POST /api/files/rename", {
      status: 409,
      body: { error: "conflict", message: "Destination exists" },
    });
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Rename");
    const input = await waitFor(() => editRowInput());

    fireEvent.change(input, { target: { value: "whatever" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() => expect(editRowError()).toBe("Destination exists"));
    expect(
      document.querySelector('[data-slot="file-tree-edit-row"] input'),
    ).not.toBeNull();
    // The renamed row is replaced by the editing row while it is open.
    expect(document.querySelector('[data-path="docs"]')).toBeNull();
  });

  test("renaming to a loaded sibling name is rejected client-side", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Rename");
    const input = await waitFor(() => editRowInput());

    fireEvent.change(input, { target: { value: "README.md" } });
    fireEvent.keyDown(input, { key: "Enter" });

    await waitFor(() =>
      expect(editRowError()).toBe('"README.md" already exists in this folder.'),
    );
    expect(requests.renames).toEqual([]);
  });

  test("Escape cancels the rename without a request", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Rename");
    const input = await waitFor(() => editRowInput());

    fireEvent.keyDown(input, { key: "Escape" });

    await waitFor(() =>
      expect(
        document.querySelector('[data-slot="file-tree-edit-row"]'),
      ).toBeNull(),
    );
    expect(requests.renames).toEqual([]);
    expect(rowFor("docs")).not.toBeNull();
  });
});

describe("delete permanently (4.4)", () => {
  async function openDeleteDialog(): Promise<HTMLElement> {
    return waitFor(() => {
      const el = document.querySelector('[data-slot="dialog-content"]');
      if (!el) throw new Error("confirm dialog not open");
      return el as HTMLElement;
    });
  }

  test("confirming deletes the subtree recursively, prunes state, and refreshes the parent", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");
    await expandFolder("docs");
    await screen.findByText("guide.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Delete Permanently");

    const dialog = await openDeleteDialog();
    expect(dialog.textContent).toContain('Delete "docs"?');
    expect(dialog.textContent).toContain("permanently deleted");

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Permanently" }),
    );

    await waitFor(() =>
      expect(requests.deletes).toEqual([{ path: "docs", recursive: "1" }]),
    );
    await waitFor(() =>
      expect(document.querySelector('[data-path="docs"]')).toBeNull(),
    );
    // The expanded children went with the subtree...
    expect(screen.queryByText("guide.md")).toBeNull();
    // ...and no post-delete reload targets the pruned paths.
    expect(requests.tree.filter((path) => path === "docs").length).toBe(1);
    // The parent (root) was force-reloaded.
    expect(requests.tree.filter((path) => path === "").length).toBeGreaterThan(
      1,
    );
  });

  test("declining changes nothing and sends no request", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Delete Permanently");

    const dialog = await openDeleteDialog();
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(document.querySelector('[data-slot="dialog-content"]')).toBeNull(),
    );
    expect(requests.deletes).toEqual([]);
    expect(rowFor("docs")).not.toBeNull();
  });

  test("a failed delete surfaces in the panel banner", async () => {
    failures.set("DELETE /api/files/text", {
      status: 500,
      body: { error: "io", message: "disk on fire" },
    });
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Delete Permanently");

    const dialog = await openDeleteDialog();
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Delete Permanently" }),
    );

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toBe("disk on fire");
    expect(rowFor("docs")).not.toBeNull();
  });
});

describe("open with, copy path, find in folder, new notebook (4.5)", () => {
  test("Open With... creates a session with the folder cwd and opens its terminal", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Open With...");

    await waitFor(() => expect(requests.sessions).toHaveLength(1));
    const body = requests.sessions[0] as { name: string; cwd?: string };
    expect(body.cwd).toBe("docs");
    expect(body.name).toMatch(/^new-\d+$/);
    await waitFor(() =>
      expect(h.openSurface).toHaveBeenCalledWith(
        TERMINAL_SURFACE_ID,
        body.name,
        { home: "center" },
      ),
    );
  });

  test("Open With... failure surfaces in the banner and opens nothing", async () => {
    failures.set("POST /api/sessions", {
      status: 500,
      body: { error: "io", message: "spawn failed" },
    });
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Open With...");

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toBe('Could not open a terminal in "docs".');
    expect(
      h.openSurface.mock.calls.some((call) => call[0] === TERMINAL_SURFACE_ID),
    ).toBe(false);
  });

  test("Copy Path writes the absolute path at the workspace root (spec scenario)", async () => {
    activate("s1", "/srv/project");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");
    await expandFolder("src");
    await screen.findByText("app");

    const menu = await openRowMenu("src/app");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() =>
      expect(writeTextMock).toHaveBeenCalledWith("/srv/project/src/app"),
    );
  });

  test("Copy Path under an inWorkspace root does not double-prefix", async () => {
    activate("s2", "/srv/project/src");
    render(<FileExplorerPanel />);
    await screen.findByText("alpha.ts");

    const menu = await openRowMenu("src/app");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() =>
      expect(writeTextMock).toHaveBeenCalledWith("/srv/project/src/app"),
    );
  });

  test("Copy Path normalizes a trailing-slash cwd", async () => {
    activate("s3", "/srv/project/");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() =>
      expect(writeTextMock).toHaveBeenCalledWith("/srv/project/docs"),
    );
  });

  test("Copy Path falls back to the relative path without an active cwd", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("docs"));
  });

  test("Copy Path falls back to the relative path outside the workspace", async () => {
    activate("s4", "/tmp/outside");
    render(<FileExplorerPanel />);
    await screen.findByText(BANNER);

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("docs"));
  });

  test("Copy Path falls back to the relative path when cwd and root mismatch", async () => {
    activate("s5", "/weird");
    render(<FileExplorerPanel />);
    await screen.findByText("alpha.ts"); // rooted at "src"

    const menu = await openRowMenu("src/app");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("src/app"));
  });

  test("Copy Path falls back to the textarea path without the async clipboard", async () => {
    delete (navigator as { clipboard?: unknown }).clipboard;
    const execCommand = vi.fn(() => true);
    Object.defineProperty(document, "execCommand", {
      value: execCommand,
      configurable: true,
    });
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Copy Path");

    await waitFor(() => expect(execCommand).toHaveBeenCalledWith("copy"));
    expect(writeTextMock).not.toHaveBeenCalled();
    delete (document as { execCommand?: unknown }).execCommand;
  });

  test("Find in Folder... stores the intent and requests the search surface", async () => {
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "Find in Folder...");

    expect(h.activateSidebarPanel).toHaveBeenCalledWith("right", "search");
    expect(consumePendingSearchScope()).toBe("docs");
  });

  test("New Notebook creates in the clicked folder and opens the surface", async () => {
    h.createUntitledNotebook.mockResolvedValue("docs/untitled-notebook.md");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New Notebook");

    await waitFor(() =>
      expect(h.createUntitledNotebook).toHaveBeenCalledWith("docs"),
    );
    await waitFor(() =>
      expect(h.openSurface).toHaveBeenCalledWith(
        NOTEBOOK_SURFACE_ID,
        "docs/untitled-notebook.md",
      ),
    );
    await waitFor(() => expect(requests.tree).toContain("docs"));
  });

  test("the toolbar notebook button keeps targeting the navigation root", async () => {
    h.createUntitledNotebook.mockResolvedValue("untitled-notebook.md");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    fireEvent.click(screen.getByLabelText("New notebook"));

    await waitFor(() =>
      expect(h.createUntitledNotebook).toHaveBeenCalledWith(""),
    );
    await waitFor(() =>
      expect(h.openSurface).toHaveBeenCalledWith(
        NOTEBOOK_SURFACE_ID,
        "untitled-notebook.md",
      ),
    );
  });

  test("a notebook creation failure surfaces in the banner", async () => {
    h.createUntitledNotebook.mockRejectedValue(new Error("notebook boom"));
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    const menu = await openRowMenu("docs");
    await clickMenuItem(menu, "New Notebook");

    const banner = await screen.findByRole("alert");
    expect(banner.textContent).toBe("notebook boom");
  });
});

describe("themed row icons (catalog glyphs)", () => {
  // Rows paint the resolved glyph asset as an <img>; a directory row's other
  // leading glyph is the kit's expander chevron (an svg, not an img).
  const glyphSrc = (path: string) =>
    document
      .querySelector(`[data-path="${path}"]`)
      ?.querySelector("img")
      ?.getAttribute("src") ?? null;
  const spriteUses = (path: string) =>
    [
      ...(document
        .querySelector(`[data-path="${path}"]`)
        ?.querySelectorAll("use") ?? []),
    ].map((use) => use.getAttribute("href"));
  const asset = (themeId: string, glyphId: string) =>
    `/api/appearance/icons/${themeId}/${glyphId}`;

  test("file rows resolve the theme's asset per name and extension", async () => {
    setIconTheme("webstorm");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    // README.md matches the `md` extension rule; package.json would match its
    // exact-name rule first.
    expect(glyphSrc("README.md")).toBe(asset("webstorm", "markdown"));

    await expandFolder("src");
    await screen.findByText("alpha.ts");
    expect(glyphSrc("src/alpha.ts")).toBe(asset("webstorm", "typescript"));
  });

  test("directory rows reflect expansion with the theme's folder glyphs", async () => {
    setIconTheme("webstorm");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    // Collapsed: the `src` name rule and the generic folder default.
    expect(glyphSrc("src")).toBe(asset("webstorm", "folder-src"));
    expect(glyphSrc("docs")).toBe(asset("webstorm", "folder"));

    await expandFolder("src");
    expect(glyphSrc("src")).toBe(asset("webstorm", "folder-src-open"));
    await expandFolder("docs");
    expect(glyphSrc("docs")).toBe(asset("webstorm", "folder-open"));
  });

  test("a theme without expanded rules paints the collapsed glyph", async () => {
    setIconTheme("symbols");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    expect(glyphSrc("README.md")).toBe(asset("symbols", "file-o"));
    await expandFolder("src");
    expect(glyphSrc("src")).toBe(asset("symbols", "folder-o"));
  });

  test("without a catalog the kit's generic sprite glyphs paint", async () => {
    __resetThemeCatalogForTests();
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");

    // The kit's default row icons: sprite <use> references, no <img>.
    expect(document.querySelector('[data-path="README.md"] img')).toBeNull();
    expect(spriteUses("README.md")).toContain("#kit-file-2");
    expect(spriteUses("docs")).toContain("#kit-folder-2");
  });

  test("switching the icon theme re-renders the rows with the new glyphs", async () => {
    setIconTheme("webstorm");
    render(<FileExplorerPanel />);
    await screen.findByText("README.md");
    expect(glyphSrc("README.md")).toBe(asset("webstorm", "markdown"));

    act(() => {
      setIconTheme("symbols");
    });

    await waitFor(() =>
      expect(glyphSrc("README.md")).toBe(asset("symbols", "file-o")),
    );
  });
});

describe("the active project drives the explorer", () => {
  test("every tree, navigation and watch request names the active project", async () => {
    render(<FileExplorerPanel />);

    await waitFor(() => expect(requests.tree).toContain(""));
    expect([...new Set(requests.treeProjects)]).toEqual(["default"]);
    expect(h.hubs.map((hub) => hub.project)).toEqual(["default"]);

    activate("s1", "/workspace/src");
    await screen.findByText("alpha.ts");

    expect([...new Set(requests.navigationProjects)]).toEqual(["default"]);
    expect([...new Set(requests.treeProjects)]).toEqual(["default"]);
    expect(h.hubs.at(-1)?.project).toBe("default");
  });

  test("a project switch discards the tree, re-watches, and re-names the banner", async () => {
    projectsApi.addProject({ id: "docs", alias: "Docs", path: "/srv/docs" });
    projectTrees.set(
      "docs",
      new Map([
        ["", [{ name: "notes.txt", path: "notes.txt", type: "file" } as Entry]],
      ]),
    );
    render(<FileExplorerPanel />);
    await waitFor(() => expect(requests.tree).toContain(""));
    await screen.findByText("README.md");

    // The cwd lies outside the first project: the banner names that project.
    activate("s1", "/tmp/outside");
    await screen.findByText(BANNER);

    act(() => projectsApi.chooseProject("docs"));

    // The previous project's tree is gone, not merged into the new one.
    await screen.findByText("notes.txt");
    expect(screen.queryByText("README.md")).toBeNull();
    // The banner follows the active project.
    await screen.findByText("Current cwd is outside Docs");
    expect(screen.queryByText(BANNER)).toBeNull();
    // The previous watch closed and the new one names the new project.
    expect(h.hubs[0]?.closed).toBe(true);
    expect(h.hubs.at(-1)?.project).toBe("docs");
    // Nothing after the switch reaches back into the previous project.
    expect(requests.treeProjects.at(-1)).toBe("docs");
    expect(requests.navigationProjects.at(-1)).toBe("docs");
  });
});
