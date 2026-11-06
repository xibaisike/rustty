import { expect, test } from "@playwright/test";
import { createSession, typeInTerminal, waitForTerminal } from "./helpers";

test.setTimeout(20_000);

const changes = {
  entries: [
    { path: "src/app.ts", oldPath: null, states: ["staged", "unstaged"] },
    { path: "docs/readme.md", oldPath: null, states: ["untracked"] },
  ],
  clean: false,
  truncated: false,
};

const diff = {
  oldPath: "src/app.ts",
  newPath: "src/app.ts",
  availability: "text",
  truncated: false,
  hunks: [
    {
      header: "@@ -1 +1 @@",
      lines: [
        {
          kind: "deletion",
          oldLine: 1,
          newLine: null,
          content: "old",
          noNewline: false,
        },
        {
          kind: "addition",
          oldLine: null,
          newLine: 1,
          content: "new",
          noNewline: false,
        },
      ],
    },
  ],
  oldText: "old\n",
  newText: "new\n",
};

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    class MockEventSource {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 2;
      readyState = MockEventSource.OPEN;
      onopen: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;

      constructor(public url: string) {
        const scope = window as typeof window & {
          __gitWatchSources?: MockEventSource[];
        };
        (scope.__gitWatchSources ??= []).push(this);
        setTimeout(() => this.onopen?.(new Event("open")), 0);
      }

      close() {
        this.readyState = MockEventSource.CLOSED;
      }
    }
    Object.assign(window, { EventSource: MockEventSource });
  });
});

test("Git manager covers changes, branches, stashes, diffs, watcher refresh, and cwd changes", async ({
  page,
}) => {
  let changesRequests = 0;
  let clean = true;
  const contextCwds: string[] = [];

  await page.route("**/api/git/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/context")) {
      const cwd = url.searchParams.get("cwd") ?? "";
      contextCwds.push(cwd);
      await route.fulfill({
        json: {
          state: "ready",
          repository: cwd.endsWith("second") ? "second" : "demo",
          head: "main",
        },
      });
    } else if (url.pathname.endsWith("/changes")) {
      changesRequests += 1;
      await route.fulfill({
        json: clean ? { entries: [], clean: true, truncated: false } : changes,
      });
    } else if (url.pathname.endsWith("/branches")) {
      await route.fulfill({
        json: {
          branches: [
            {
              name: "main",
              remote: false,
              current: true,
              commit: "1234567890abcdef",
              reachableCommits: 3,
              ahead: 1,
              behind: 0,
            },
            {
              name: "origin/main",
              remote: true,
              current: false,
              commit: "abcdef1234567890",
              reachableCommits: 2,
              ahead: null,
              behind: null,
            },
          ],
          truncated: false,
        },
      });
    } else if (/\/stashes\/[^/]+$/.test(url.pathname)) {
      await route.fulfill({
        json: { id: "stash-oid", files: [diff], truncated: false },
      });
    } else if (url.pathname.endsWith("/tags")) {
      await route.fulfill({ json: { tags: [], truncated: false } });
    } else if (url.pathname.endsWith("/stashes")) {
      await route.fulfill({
        json: {
          entries: [
            { id: "stash-oid", message: "WIP feature", createdAt: "1" },
          ],
          truncated: false,
        },
      });
    } else if (url.pathname.endsWith("/diff")) {
      await route.fulfill({ json: diff });
    } else if (url.pathname.endsWith("/stash")) {
      await route.fulfill({
        json: {
          stashes: { entries: [], truncated: false },
          changes: { entries: [], clean: true, truncated: false },
        },
      });
    } else {
      await route.fallback();
    }
  });

  await page.goto("/?mode=session&rendererType=dom");
  const sessionName = `git-manager-${Date.now()}`;
  await createSession(page, sessionName);
  await waitForTerminal(page);
  await typeInTerminal(page, "printf '\\033]7;file:///workspace/demo\\a'");
  await page.locator(".xterm-helper-textarea").press("Enter");
  await page.getByRole("button", { name: "Git", exact: true }).click();

  const panel = page.getByRole("region", { name: "Git", exact: true });
  await expect(panel.getByText(/Working tree clean/)).toBeVisible();

  clean = false;
  await page.evaluate(() => {
    const scope = window as typeof window & {
      __gitWatchSources?: Array<{
        onmessage: ((event: MessageEvent) => void) | null;
      }>;
    };
    scope.__gitWatchSources?.[0]?.onmessage?.(
      new MessageEvent("message", {
        data: JSON.stringify({ kind: "modify", path: "src/app.ts" }),
      }),
    );
  });
  await expect.poll(() => changesRequests).toBeGreaterThan(1);
  await expect(panel.getByRole("tree", { name: "Changes" })).toBeVisible();
  await expect(
    panel.getByRole("treeitem").filter({ hasText: "app.ts" }).first(),
  ).toBeVisible();

  // Branches and Stashes are always-mounted sections now: no view switch.
  // The branch rows are the accordion list (name, current marker, Local or
  // Remote), not the old metrics strip the tabbed branch pane carried.
  await expect(
    panel.getByRole("listitem").filter({ hasText: "main" }).first(),
  ).toContainText("Current");
  await expect(
    panel.getByRole("listitem").filter({ hasText: "origin/main" }),
  ).toContainText("Remote");

  const stashes = panel.locator('[data-section-id="stashes"]');
  await stashes.getByRole("button", { name: /WIP feature/ }).click();
  // The stash's files render through the kit's changes panel: tree rows. The
  // main working-tree tree is mounted too, so scope to the stash section.
  const stashFile = stashes.getByRole("treeitem", { name: /app\.ts/ });
  await expect(stashFile).toBeVisible();
  await stashFile.click();
  await expect(page.getByRole("region", { name: "Git diff" })).toBeVisible();
  await page.getByRole("button", { name: "Side-by-side diff" }).click();
  // Monaco diff: original and modified panes side by side.
  await expect(
    page.locator(".monaco-diff-editor .editor.original"),
  ).toBeVisible();
  await expect(
    page.locator(".monaco-diff-editor .editor.modified"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Inline diff" }).click();
  await expect(page.locator(".monaco-diff-editor")).toContainText("new");

  await page
    .locator(
      `[data-zone-tabs="center"] [data-zone-tab="terminal::${sessionName}"]`,
    )
    .click();
  await typeInTerminal(page, "printf '\\033]7;file:///workspace/second\\a'");
  await page.locator(".xterm-helper-textarea").press("Enter");
  await expect(panel.getByText("second", { exact: true })).toBeVisible();
  expect(contextCwds).toContain("/workspace/demo");
  expect(contextCwds).toContain("/workspace/second");
});

test("Git manager displays an unavailable environment without treating it as empty", async ({
  page,
}) => {
  await page.route("**/api/git/context**", (route) =>
    route.fulfill({
      status: 501,
      json: {
        error: "capability_unavailable",
        message: "Git support is unavailable.",
      },
    }),
  );

  await page.goto("/?mode=session&rendererType=dom");
  await createSession(page, `git-unavailable-${Date.now()}`);
  await waitForTerminal(page);
  await typeInTerminal(page, "printf '\\033]7;file:///workspace/demo\\a'");
  await page.locator(".xterm-helper-textarea").press("Enter");
  await page.getByRole("button", { name: "Git", exact: true }).click();

  const panel = page.getByRole("region", { name: "Git", exact: true });
  await expect(panel).toContainText("Git is unavailable");
  await expect(panel.getByText(/Working tree clean/)).toHaveCount(0);
});
