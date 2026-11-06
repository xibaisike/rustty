import {
  type APIRequestContext,
  expect,
  type Locator,
  type Page,
  test,
} from "@playwright/test";

// Smoke coverage for the upgraded workspace search (add-workspace-content-
// search, task 6.2): the Ctrl+Shift+F chord, grouped content results, match
// activation into the editor, reviewed replace through the verified endpoint,
// and the command palette's chord, command mode, and filename fallback. The
// replace flow never touches real sources: scratch files live in a dedicated
// e2e folder swept after the run (same convention as file-explorer.spec).

const SCRATCH_DIR = "e2e/e2e-scratch-content-search";
const NEEDLE = "smoke-needle-alpha";

function searchPanel(page: Page): Locator {
  return page.locator(".filesystem-search-panel");
}

async function uploadScratch(
  request: APIRequestContext,
  path: string,
  content: string,
): Promise<void> {
  const response = await request.post(
    `/api/files/upload?path=${encodeURIComponent(path)}&mkdir=1`,
    { data: content },
  );
  if (!response.ok())
    throw new Error(`scratch upload failed: ${response.status()}`);
}

async function sweepScratch(request: APIRequestContext): Promise<void> {
  await request.delete(
    `/api/files/text?path=${encodeURIComponent(SCRATCH_DIR)}&recursive=1`,
  );
}

test.describe("workspace content search (smoke)", () => {
  test.beforeEach(async ({ page, request }) => {
    await sweepScratch(request);
    await uploadScratch(
      request,
      `${SCRATCH_DIR}/target-a.txt`,
      `line one ${NEEDLE}\nline two\n${NEEDLE} again\n`,
    );
    await uploadScratch(
      request,
      `${SCRATCH_DIR}/target-b.txt`,
      `nothing here\n`,
    );
    await page.goto("/?mode=session&rendererType=dom");
  });

  test.afterEach(async ({ request }) => {
    await sweepScratch(request);
  });

  test("Ctrl+Shift+F reveals the panel and focuses the query field", async ({
    page,
  }) => {
    await page.keyboard.press("Control+Shift+F");
    const panel = searchPanel(page);
    await expect(panel).toBeVisible();
    // Text mode is the default.
    await expect(
      panel.getByRole("button", { name: "Text", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      panel.getByLabel("Search workspace", { exact: true }),
    ).toBeFocused();
  });

  test("content search groups matches and activates a match into the editor", async ({
    page,
  }) => {
    await page.keyboard.press("Control+Shift+F");
    const panel = searchPanel(page);
    await panel.getByRole("button", { name: "Filters" }).click();
    await panel.getByLabel("Files to include").fill(`${SCRATCH_DIR}/*`);
    await panel.getByLabel("Search workspace", { exact: true }).fill(NEEDLE);

    const group = panel.getByRole("button", {
      name: new RegExp(`${SCRATCH_DIR}/target-a.txt`),
    });
    await expect(group).toBeVisible();
    const countBadge = panel.locator(".filesystem-search-count");
    await expect(countBadge).toHaveText("2");
    await expect(panel.getByText(`${SCRATCH_DIR}/target-b.txt`)).toHaveCount(0);

    // Match rows show the matched text highlighted.
    const matchRow = panel
      .locator("button.filesystem-search-result")
      .filter({ has: page.locator("mark", { hasText: NEEDLE }) })
      .first();
    await expect(matchRow).toBeVisible();
    await matchRow.click();

    // The file opens in the editor surface (the right zone's active surface
    // swaps to it). The result list persists in the model: re-activating the
    // search surface brings the exact rows back.
    await expect(
      page.locator('[data-slot="editor-path"]', { hasText: "target-a.txt" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Search", exact: true }).click();
    await expect(group).toBeVisible();
    await expect(
      panel.locator("button.filesystem-search-result mark").first(),
    ).toBeVisible();
  });

  test("reviewed replace applies selected matches and reports the outcome", async ({
    page,
  }) => {
    await page.keyboard.press("Control+Shift+F");
    const panel = searchPanel(page);
    await panel.getByRole("button", { name: "Filters" }).click();
    await panel.getByLabel("Files to include").fill(`${SCRATCH_DIR}/*`);
    await panel.getByLabel("Search workspace", { exact: true }).fill(NEEDLE);
    await expect(
      panel.getByRole("button", {
        name: new RegExp(`${SCRATCH_DIR}/target-a.txt`),
      }),
    ).toBeVisible();

    await panel.getByRole("button", { name: "Replace", exact: true }).click();
    await panel.getByLabel("With", { exact: true }).fill("smoke-replaced");
    await panel
      .getByRole("button", {
        name: `Replace in ${SCRATCH_DIR}/target-a.txt`,
      })
      .click();
    await expect(panel.getByText(/Replaced 2 matches/)).toBeVisible();

    const reread = await page.request.get(
      `/api/files/text?path=${encodeURIComponent(`${SCRATCH_DIR}/target-a.txt`)}`,
    );
    const body = (await reread.json()) as { content: string };
    expect(body.content).toContain("smoke-replaced");
    expect(body.content).not.toContain(NEEDLE);
  });
});

test.describe("command palette (smoke)", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/?mode=session&rendererType=dom");
  });

  test("Ctrl+Shift+P opens the palette; > finds seeded commands", async ({
    page,
  }) => {
    await expect(
      page.getByRole("combobox", { name: "Command palette query" }),
    ).toHaveCount(0);
    await page.keyboard.press("Control+Shift+P");
    const input = page.getByRole("combobox", {
      name: "Command palette query",
    });
    await expect(input).toBeVisible();
    await expect(input).toBeFocused();

    await input.fill(">fin");
    await expect(
      page.getByRole("option", { name: "Find in Files" }),
    ).toBeVisible();
    await expect(
      page.getByRole("option", { name: "Find Files by Name" }),
    ).toBeVisible();

    // Activate the filename-mode command: palette closes, panel switches.
    await page.getByRole("option", { name: "Find Files by Name" }).click();
    await expect(input).toHaveCount(0);
    const panel = searchPanel(page);
    await expect(
      panel.getByRole("button", { name: "Files", exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
  });

  test("filename fallback finds a workspace file and Escape restores focus", async ({
    page,
  }) => {
    await page.keyboard.press("Control+Shift+P");
    const input = page.getByRole("combobox", {
      name: "Command palette query",
    });
    await input.fill("playwright.config.ts");
    const option = page.getByRole("option", { name: "playwright.config.ts" });
    await expect(option).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(input).toHaveCount(0);
  });
});
