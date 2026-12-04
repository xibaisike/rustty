import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";
import {
  createSession,
  runInTerminal,
  typeInTerminal,
  waitForTerminalConnected,
} from "./helpers";

// --- Folder-menu flow helpers (tasks.md 6.1) --------------------------------
// DOM contract: tree rows are [role="treeitem"][title=<node.path>]; the
// right-click menu content is [data-slot="file-tree-row-menu"] with
// role="menuitem" entries; the inline editing row is
// [data-slot="file-tree-edit-row"] wrapping the input; the confirm dialog is
// [data-slot="dialog-content"].

const SCRATCH_PREFIX = "e2e-scratch-";

function treeRow(page: Page, path: string): Locator {
  return page.locator(`[role="treeitem"][title="${path}"]`);
}

async function expandFolder(page: Page, path: string): Promise<void> {
  const row = treeRow(page, path);
  await expect(row).toBeVisible();
  if ((await row.getAttribute("aria-expanded")) !== "true") {
    await row.click();
    await expect(row).toHaveAttribute("aria-expanded", "true");
  }
}

async function openRowMenu(page: Page, path: string): Promise<Locator> {
  const row = treeRow(page, path);
  await expect(row).toBeVisible();
  await row.click({ button: "right" });
  const menu = page.locator('[data-slot="file-tree-row-menu"]');
  await expect(menu).toBeVisible();
  return menu;
}

async function clickMenuItem(menu: Locator, label: string): Promise<void> {
  await menu.getByRole("menuitem", { name: label, exact: true }).click();
}

async function expectEditRow(page: Page, suggestion: string): Promise<Locator> {
  const input = page.locator('[data-slot="file-tree-edit-row"] input');
  await expect(input).toBeVisible();
  await expect(input).toHaveValue(suggestion);
  return input;
}

async function ensureFilesPanelOpen(page: Page): Promise<void> {
  const tree = page.getByRole("tree", { name: "Workspace files" });
  if (!(await tree.isVisible().catch(() => false))) {
    await page.getByRole("button", { name: "Files", exact: true }).click();
  }
  await expect(tree).toBeVisible();
}

/** Drop stale scratch folders left by failed runs so artifacts never pile up. */
async function sweepScratchFolders(request: APIRequestContext): Promise<void> {
  const listing = await request.get("/api/files/tree?path=e2e&limit=200");
  if (!listing.ok()) return;
  const body = (await listing.json()) as {
    entries?: Array<{ name: string; path: string }>;
  };
  for (const entry of body.entries ?? []) {
    if (entry.name.startsWith(SCRATCH_PREFIX)) {
      await request.delete(
        `/api/files/text?path=${encodeURIComponent(entry.path)}&recursive=1`,
      );
    }
  }
}

/** UI flow: right-click e2e → New Folder → inline-create a scratch folder. */
async function createScratchFolder(page: Page, name: string): Promise<string> {
  const path = `e2e/${name}`;
  await expandFolder(page, "e2e");
  const menu = await openRowMenu(page, "e2e");
  await clickMenuItem(menu, "New Folder");
  const input = await expectEditRow(page, "untitled-folder");
  await input.fill(name);
  await input.press("Enter");
  await expect(treeRow(page, path)).toBeVisible();
  return path;
}

/** UI flow: right-click → Delete Permanently → confirm; the row must go. */
async function deleteFolderViaUi(page: Page, path: string): Promise<void> {
  const menu = await openRowMenu(page, path);
  await clickMenuItem(menu, "Delete Permanently");
  const dialog = page.locator('[data-slot="dialog-content"]');
  await expect(dialog).toBeVisible();
  await dialog
    .getByRole("button", { name: "Delete Permanently", exact: true })
    .click();
  await expect(treeRow(page, path)).toHaveCount(0);
  await expect(dialog).toHaveCount(0);
}

/** Poll the real server's e2e listing for paths under the scratch prefix. */
async function serverScratchPaths(
  request: APIRequestContext,
  prefix: string,
): Promise<string[]> {
  const listing = await request.get("/api/files/tree?path=e2e&limit=200");
  if (!listing.ok()) return [];
  const body = (await listing.json()) as {
    entries?: Array<{ path: string }>;
  };
  return (body.entries ?? [])
    .map((entry) => entry.path)
    .filter((path) => path.startsWith(prefix));
}

test.describe("Workspace file explorer", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/?mode=session&rendererType=dom");
    await page.getByRole("button", { name: "Files" }).click();
    await expect(
      page.getByRole("tree", { name: "Workspace files" }),
    ).toBeVisible();
  });

  test("browses and expands a workspace directory", async ({ page }) => {
    const tree = page.getByRole("tree", { name: "Workspace files" });
    await expect(tree).toBeVisible();
    // Kit FileTree semantics: a row click expands a directory (aria-expanded)
    // and selects it (aria-selected); children stream in below.
    const directory = tree
      .locator('[role="treeitem"]')
      .filter({
        has: page.locator(
          'use[href="#kit-folder-2"], use[href="#kit-folder-open"]',
        ),
      })
      .first();
    if (await directory.count()) {
      await directory.click();
      await expect(directory).toHaveAttribute("aria-expanded", "true");
      await expect(directory).toHaveAttribute("aria-selected", "true");
      await expect(
        tree
          .locator('[role="treeitem"]')
          .filter({ has: page.locator('use[href="#kit-file-2"]') })
          .first(),
      ).toBeVisible();
    }
  });

  test("exposes search and upload affordances", async ({ page }) => {
    await page.getByRole("button", { name: "Search" }).click();
    // The panel defaults to content mode (add-workspace-content-search);
    // filename mode keeps the Name field.
    await expect(
      page.getByRole("textbox", { name: "Query", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Filename", exact: true }).click();
    await expect(
      page.getByRole("textbox", { name: "Name", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Files" }).click();
    await expect(
      page.getByRole("tree", { name: "Workspace files" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Upload file" }),
    ).toBeVisible();
  });

  test("follows an active cwd and returns to the fixed root outside the workspace", async ({
    page,
  }) => {
    // Composite flow — session create, terminal connect, several shell cwd
    // changes, session delete — needs more than the 5s suite default.
    test.setTimeout(30_000);
    const fileRequests: Array<{
      pathname: string;
      path: string | null;
      cwd: string | null;
    }> = [];
    page.on("request", (request) => {
      if (!request.url().includes("/api/files/")) return;
      const url = new URL(request.url());
      fileRequests.push({
        pathname: url.pathname,
        path: url.searchParams.get("path"),
        cwd: url.searchParams.get("cwd"),
      });
    });

    // The e2e server runs with --file-root at this package directory; derive
    // the absolute workspace paths from it instead of hard-coding a machine.
    const workspaceRoot = process.cwd();
    const filePath = (suffix: string) =>
      fileRequests
        .filter((entry) => entry.pathname.endsWith(`/api/files/${suffix}`))
        .map((entry) => entry.path ?? "");
    const treePaths = () => filePath("tree");

    // Rail icons toggle: clicking the panel that is already active collapses
    // its sidebar. Ensure the panel we need is open instead of blindly clicking.
    const ensureSessionsPanel = async () => {
      const form = page.getByRole("textbox", {
        name: "Session name",
        exact: true,
      });
      if (!(await form.isVisible().catch(() => false))) {
        await page.getByRole("button", { name: "Sessions" }).click();
      }
      await expect(form).toBeVisible();
    };
    const ensureFilesPanel = async () => {
      const tree = page.getByRole("tree", { name: "Workspace files" });
      if (!(await tree.isVisible().catch(() => false))) {
        await page.getByRole("button", { name: "Files" }).click();
      }
      await expect(tree).toBeVisible();
    };
    // Real cwd changes: the shell reports OSC 7 through its own prompt, which
    // is the same chain the spec scenario describes ("activates a session whose
    // cwd is within the workspace root"). Forging OSC 7 does not work — the
    // next prompt re-reports the shell's real cwd.
    const runCommand = async (command: string) => {
      await typeInTerminal(page, command);
      await page.locator(".xterm-helper-textarea").press("Enter");
    };

    // The sessions panel is the default-active left rail panel; driving it
    // directly avoids collapsing it.
    await createSession(page, "file-cwd-e2e");
    await page
      .getByRole("button", { name: "file-cwd-e2e", exact: true })
      .click();
    await waitForTerminalConnected(page);
    // The spawn cwd is the workspace root: no banner, root listing only.
    await ensureFilesPanel();
    await expect(
      page.getByText("Current cwd is outside file_root"),
    ).toHaveCount(0);

    // An in-workspace cwd becomes the navigation root.
    await runCommand("cd src");
    await ensureFilesPanel();
    await expect.poll(() => treePaths().includes("src")).toBe(true);
    await expect(
      page.getByText("Current cwd is outside file_root"),
    ).toHaveCount(0);

    // A cwd change to another in-workspace directory re-roots the tree.
    await runCommand(`cd ${workspaceRoot}/e2e`);
    await ensureFilesPanel();
    await expect.poll(() => treePaths().includes("e2e")).toBe(true);

    // An outside cwd keeps the fixed workspace root and explains why.
    await runCommand("cd /tmp");
    await ensureFilesPanel();
    await expect(page.getByText("Current cwd is outside file_root")).toHaveText(
      "Current cwd is outside file_root",
    );
    await expect
      .poll(() =>
        fileRequests
          .filter((entry) => entry.pathname.endsWith("/api/files/navigation"))
          .some((entry) => entry.cwd === "/tmp"),
      )
      .toBe(true);

    // Returning to the workspace root clears the banner.
    await runCommand(`cd ${workspaceRoot}`);
    await ensureFilesPanel();
    await expect(
      page.getByText("Current cwd is outside file_root"),
    ).toHaveCount(0);

    // Deleting the active session also returns to the configured workspace root.
    // Close the terminal tab first: deleting a session with a live WebSocket
    // connection leaves the server in a bad state for later tests.
    await page
      .getByRole("tab", { name: /file-cwd-e2e/ })
      .getByRole("button", { name: "Close file-cwd-e2e" })
      .click();
    await expect(page.getByRole("tab", { name: /file-cwd-e2e/ })).toHaveCount(
      0,
    );

    await ensureSessionsPanel();
    // The row action is a sibling of the session row button, so scope the
    // list item rather than the row button (an empty session list is fine too).
    const row = page
      .getByRole("list", { name: "Sessions" })
      .getByRole("listitem")
      .filter({
        has: page.getByRole("button", { name: "file-cwd-e2e", exact: true }),
      });
    if (await row.count()) {
      await row.hover();
      await row
        .getByRole("button", { name: "Delete session file-cwd-e2e" })
        .click();
      const confirm = row.getByRole("button", { name: "Delete", exact: true });
      await expect(confirm).toBeVisible({ timeout: 2000 });
      await confirm.click();
      await expect(
        page.getByRole("list", { name: "Sessions" }).getByRole("listitem"),
      ).toHaveCount(0, { timeout: 8000 });
    }
    await ensureFilesPanel();
    await expect(
      page.getByText("Current cwd is outside file_root"),
    ).toHaveCount(0);

    // Only the resolver takes an absolute cwd; every file API request path is
    // workspace-relative and never the outside directory.
    const requestedPaths = fileRequests
      .filter((entry) => !entry.pathname.endsWith("/api/files/navigation"))
      .map((entry) => entry.path)
      .filter((path): path is string => path !== null);
    for (const path of requestedPaths) {
      expect(path.startsWith("/"), `absolute file API path: ${path}`).toBe(
        false,
      );
      expect(path.split("/"), `escaping file API path: ${path}`).not.toContain(
        "..",
      );
    }
    expect(requestedPaths.some((path) => path.startsWith("tmp"))).toBe(false);
  });

  test("follows the session whose terminal tab is activated", async ({
    page,
  }) => {
    test.setTimeout(40_000);
    const treePaths: string[] = [];
    page.on("request", (request) => {
      const url = new URL(request.url());
      if (!url.pathname.endsWith("/api/files/tree")) return;
      treePaths.push(url.searchParams.get("path") ?? "");
    });

    // Two live sessions with different cwds: whichever tab is active is the
    // one the rail panel roots at (no session-list click involved).
    await page.goto("/?mode=session&rendererType=dom");
    await createSession(page, "tab-a");
    await page.getByRole("button", { name: "tab-a", exact: true }).click();
    await waitForTerminalConnected(page);
    await runInTerminal(page, "cd src");

    await createSession(page, "tab-b");
    await page.getByRole("button", { name: "tab-b", exact: true }).click();
    await waitForTerminalConnected(page);
    await runInTerminal(page, "cd e2e");

    // Exact: the open Files panel also has a "Refresh files" button.
    const filesRail = page.getByRole("button", { name: "Files", exact: true });
    if ((await filesRail.getAttribute("aria-pressed")) !== "true")
      await filesRail.click();
    const tree = page.getByRole("tree", { name: "Workspace files" });
    await expect(tree).toBeVisible();

    // Back to the first session through the center tab strip.
    await page.getByRole("tab", { name: /tab-a/ }).click();
    await expect.poll(() => treePaths.includes("src")).toBe(true);

    await page.getByRole("tab", { name: /tab-b/ }).click();
    await expect
      .poll(() => treePaths.lastIndexOf("e2e") > treePaths.lastIndexOf("src"))
      .toBe(true);
  });

  test("resolves absolute cwd metadata without widening file API paths", async ({
    request,
  }) => {
    const workspaceRoot = encodeURIComponent(process.cwd());
    const root = await request.get(
      `/api/files/navigation?cwd=${workspaceRoot}`,
    );
    expect(root.ok()).toBeTruthy();
    expect(await root.json()).toEqual({ state: "workspaceRoot", path: "" });

    const nested = await request.get(
      `/api/files/navigation?cwd=${workspaceRoot}%2Fsrc`,
    );
    expect(await nested.json()).toEqual({ state: "inWorkspace", path: "src" });

    const outside = await request.get("/api/files/navigation?cwd=%2Ftmp");
    expect(await outside.json()).toEqual({ state: "outsideWorkspace" });
  });

  test("creates a folder and a file inline, renames the folder, and deletes it permanently", async ({
    page,
    request,
  }) => {
    // Composite flow: four mutations through the folder menu plus inline
    // editing rows — well beyond the 10s suite default.
    test.setTimeout(60_000);
    const name = `${SCRATCH_PREFIX}${Date.now()}`;
    const scratchPath = `e2e/${name}`;
    const renamed = `${name}-renamed`;
    const renamedPath = `e2e/${renamed}`;
    try {
      await sweepScratchFolders(request);

      // (1) New Folder: inline creation inside the e2e listing.
      await createScratchFolder(page, name);
      await expect(treeRow(page, scratchPath)).toHaveAttribute(
        "aria-selected",
        "true",
      );
      await expect
        .poll(() => serverScratchPaths(request, `e2e/${name}`))
        .toEqual([scratchPath]);

      // (2) New File: created inside the scratch folder from its editable
      // suggestion; the new entry lands in the tree and on the server.
      await expandFolder(page, scratchPath);
      const fileMenu = await openRowMenu(page, scratchPath);
      await clickMenuItem(fileMenu, "New File");
      const fileInput = await expectEditRow(page, "untitled.txt");
      await fileInput.fill("notes.md");
      await fileInput.press("Enter");
      const fileRow = treeRow(page, `${scratchPath}/notes.md`);
      await expect(fileRow).toBeVisible();
      await expect(fileRow).toHaveAttribute("aria-selected", "true");

      // (3) Rename: the row opens pre-filled with the basename; the subtree
      // and its expansion follow the new path.
      const renameMenu = await openRowMenu(page, scratchPath);
      await clickMenuItem(renameMenu, "Rename");
      const renameInput = await expectEditRow(page, name);
      await renameInput.fill(renamed);
      await renameInput.press("Enter");
      await expect(treeRow(page, renamedPath)).toBeVisible();
      await expect(treeRow(page, scratchPath)).toHaveCount(0);
      // Expansion carried over: the child file stays visible under the new
      // path without re-expanding the renamed folder.
      await expect(treeRow(page, `${renamedPath}/notes.md`)).toBeVisible();
      await expect(treeRow(page, renamedPath)).toHaveAttribute(
        "aria-selected",
        "true",
      );

      // (4) Delete Permanently: destructive confirm dialog naming the folder,
      // then a recursive delete of the whole subtree.
      const deleteMenu = await openRowMenu(page, renamedPath);
      await clickMenuItem(deleteMenu, "Delete Permanently");
      const dialog = page.locator('[data-slot="dialog-content"]');
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(`Delete "${renamed}"?`);
      await expect(dialog).toContainText("permanently deleted");
      await dialog
        .getByRole("button", { name: "Delete Permanently", exact: true })
        .click();
      await expect(treeRow(page, renamedPath)).toHaveCount(0);
      await expect
        .poll(() => serverScratchPaths(request, `e2e/${name}`))
        .toEqual([]);
    } finally {
      // Backstop for failed runs: leave no artifact behind (no-op after the
      // UI delete above, which is the flow under test).
      await sweepScratchFolders(request);
    }
  });

  test("Open With... spawns a terminal session rooted at the folder", async ({
    page,
    request,
  }) => {
    // Session spawn + terminal connect + two cleanup round-trips.
    test.setTimeout(90_000);
    const name = `${SCRATCH_PREFIX}open-${Date.now()}`;
    const scratchPath = `e2e/${name}`;
    const sessionPosts: Array<{ name?: string; cwd?: string }> = [];
    page.on("request", (request_) => {
      if (request_.method() !== "POST") return;
      if (new URL(request_.url()).pathname !== "/api/sessions") return;
      try {
        sessionPosts.push(JSON.parse(request_.postData() ?? "{}"));
      } catch {
        sessionPosts.push({});
      }
    });
    try {
      await sweepScratchFolders(request);
      // Earlier specs leak their sessions; a leftover would steal the
      // active-session fallback after ours is deleted and re-root the Files
      // panel unpredictably.
      for (const stale of ["tab-a", "tab-b", "file-cwd-e2e"]) {
        await request.delete(`/api/sessions/${stale}`);
      }

      await createScratchFolder(page, name);

      const menu = await openRowMenu(page, scratchPath);
      await clickMenuItem(menu, "Open With...");

      // The session POST carries the folder as its workspace-relative cwd.
      await expect.poll(() => sessionPosts.length).toBe(1);
      const body = sessionPosts[0] as { name?: string; cwd?: string };
      expect(body.cwd).toBe(scratchPath);
      expect(body.name).toMatch(/^new-\d+$/);
      const sessionName = body.name as string;

      // Its terminal joins the center strip and connects.
      const tab = page.getByRole("tab", { name: sessionName });
      await expect(tab).toBeVisible();
      await waitForTerminalConnected(page);

      // Cleanup per the cwd-test pattern: close the tab FIRST, then delete
      // the session through the Sessions panel.
      await tab.getByRole("button", { name: `Close ${sessionName}` }).click();
      await expect(tab).toHaveCount(0);

      const sessions = page.getByRole("list", { name: "Sessions" });
      if (!(await sessions.isVisible().catch(() => false))) {
        await page.getByRole("button", { name: "Sessions" }).click();
      }
      await expect(sessions).toBeVisible();
      const sessionRow = sessions.getByRole("listitem").filter({
        has: page.getByRole("button", { name: sessionName, exact: true }),
      });
      await expect(sessionRow).toBeVisible();
      await sessionRow.hover();
      await sessionRow
        .getByRole("button", { name: `Delete session ${sessionName}` })
        .click();
      const confirmDelete = sessionRow.getByRole("button", {
        name: "Delete",
        exact: true,
      });
      await expect(confirmDelete).toBeVisible({ timeout: 2000 });
      await confirmDelete.click();
      await expect(sessionRow).toHaveCount(0);

      // Deleting the session returns the Files panel to the workspace root;
      // finish with the recursive UI delete so no artifact remains.
      await ensureFilesPanelOpen(page);
      if (
        await treeRow(page, "e2e")
          .isVisible()
          .catch(() => false)
      ) {
        await expandFolder(page, "e2e");
      }
      await deleteFolderViaUi(page, scratchPath);
    } finally {
      await sweepScratchFolders(request);
      for (const post of sessionPosts) {
        if (post.name) {
          await request.delete(
            `/api/sessions/${encodeURIComponent(post.name)}`,
          );
        }
      }
    }
  });

  test("Find in Folder... activates search with the folder scope pre-filled", async ({
    page,
    request,
  }) => {
    test.setTimeout(60_000);
    const name = `${SCRATCH_PREFIX}find-${Date.now()}`;
    const scratchPath = `e2e/${name}`;
    try {
      await sweepScratchFolders(request);
      await createScratchFolder(page, name);

      const menu = await openRowMenu(page, scratchPath);
      await clickMenuItem(menu, "Find in Folder...");

      // The search surface becomes active with the scope handed over.
      const folderField = page.getByRole("textbox", {
        name: "Folder",
        exact: true,
      });
      await expect(folderField).toBeVisible();
      await expect(folderField).toHaveValue(scratchPath);

      // Back to Files for the closing UI delete.
      await ensureFilesPanelOpen(page);
      await expandFolder(page, "e2e");
      await deleteFolderViaUi(page, scratchPath);
    } finally {
      await sweepScratchFolders(request);
    }
  });
});
