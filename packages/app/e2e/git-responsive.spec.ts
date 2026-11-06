import { expect, test } from "@playwright/test";
import { createSession, typeInTerminal, waitForTerminal } from "./helpers";

test.setTimeout(15_000);

test("Git panel and diff remain usable at desktop and mobile widths", async ({
  page,
}, testInfo) => {
  await page.route("**/api/git/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/context")) {
      await route.fulfill({
        json: { state: "ready", repository: "demo-repo", head: "main" },
      });
    } else if (url.pathname.endsWith("/changes")) {
      await route.fulfill({
        json: {
          entries: [
            {
              path: "src/components/long-file-name-for-responsive-layout.tsx",
              oldPath: null,
              states: ["staged", "unstaged"],
            },
            { path: "README.md", oldPath: null, states: ["untracked"] },
          ],
          clean: false,
          truncated: false,
        },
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
              reachableCommits: 12,
              ahead: 2,
              behind: 1,
            },
          ],
          truncated: false,
        },
      });
    } else if (url.pathname.endsWith("/tags")) {
      await route.fulfill({ json: { tags: [], truncated: false } });
    } else if (url.pathname.endsWith("/stashes")) {
      await route.fulfill({ json: { entries: [], truncated: false } });
    } else if (url.pathname.endsWith("/diff")) {
      await route.fulfill({
        json: {
          oldPath: "src/components/long-file-name-for-responsive-layout.tsx",
          newPath: "src/components/long-file-name-for-responsive-layout.tsx",
          availability: "text",
          truncated: false,
          hunks: [
            {
              header: "@@ -1,2 +1,2 @@",
              lines: [
                {
                  kind: "deletion",
                  oldLine: 1,
                  newLine: null,
                  content: "const previousValue = 'desktop';",
                  noNewline: false,
                },
                {
                  kind: "addition",
                  oldLine: null,
                  newLine: 1,
                  content: "const currentValue = 'responsive';",
                  noNewline: false,
                },
                {
                  kind: "context",
                  oldLine: 2,
                  newLine: 2,
                  content: "export default currentValue;",
                  noNewline: false,
                },
              ],
            },
          ],
          oldText:
            "const previousValue = 'desktop';\nexport default currentValue;\n",
          newText:
            "const currentValue = 'responsive';\nexport default currentValue;\n",
        },
      });
    } else {
      await route.fallback();
    }
  });

  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?mode=session&rendererType=dom");
  await createSession(page, `git-layout-${Date.now()}`);
  await waitForTerminal(page);
  await typeInTerminal(page, "printf '\\033]7;file:///workspace/demo-repo\\a'");
  await page.locator(".xterm-helper-textarea").press("Enter");
  await page.getByRole("button", { name: "Git", exact: true }).click();
  const gitPanel = page.getByRole("region", { name: "Git", exact: true });
  await expect(gitPanel).toBeVisible();
  await expect(gitPanel.getByText("demo-repo", { exact: true })).toBeVisible();
  await expect(page.locator(".xterm-screen")).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const desktopPath = testInfo.outputPath("git-desktop.png");
  await page.screenshot({ path: desktopPath });
  await testInfo.attach("git-desktop", {
    path: desktopPath,
    contentType: "image/png",
  });

  await page
    .getByRole("treeitem")
    .filter({ hasText: "long-file-name" })
    .first()
    .click();
  await page.getByRole("button", { name: "Side-by-side diff" }).click();
  await expect(
    page.locator(".monaco-diff-editor .editor.original").first(),
  ).toBeVisible();
  expect(
    await page.getByTestId("git-diff-content").evaluate((element) => {
      const style = getComputedStyle(element);
      return style.overflowX === "auto" && style.overflowY === "auto";
    }),
  ).toBe(true);
  const diffPath = testInfo.outputPath("git-diff-desktop.png");
  await page.screenshot({ path: diffPath });
  await testInfo.attach("git-diff-desktop", {
    path: diffPath,
    contentType: "image/png",
  });

  await page.setViewportSize({ width: 390, height: 760 });
  await page.getByRole("button", { name: "Toggle sidebar" }).click();
  await expect(page.locator(".ttyd-sidebar-overlay")).toBeVisible();
  await expect(gitPanel).toBeVisible();
  await expect
    .poll(async () =>
      page.locator(".ttyd-sidebar-overlay").evaluate((element) => {
        const rect = element.getBoundingClientRect();
        const width = Math.round(rect.width);
        return Math.round(rect.left) === 0 && width >= 260 && width <= 261;
      }),
    )
    .toBe(true);
  expect(
    await page
      .locator(".ttyd-sidebar-overlay")
      .evaluate(
        (element) => element.getBoundingClientRect().right <= window.innerWidth,
      ),
  ).toBe(true);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  const mobilePath = testInfo.outputPath("git-mobile.png");
  await page.screenshot({ path: mobilePath });
  await testInfo.attach("git-mobile", {
    path: mobilePath,
    contentType: "image/png",
  });
});
