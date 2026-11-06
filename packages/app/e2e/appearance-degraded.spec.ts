import { expect, test } from "@playwright/test";
import {
  inlineToken,
  startTtyd,
  type TtydHandle,
  waitForPortFree,
} from "./theme-catalog-server";

/**
 * Catalog degradation and recovery (change register-builtin-theme-catalog,
 * task 7.2): the app boots against a ttyd WITHOUT --themes-dir (the catalog
 * routes answer 503 theme_catalog_unavailable), renders the kit's default
 * appearance with generic glyphs, and explains the state in Settings →
 * Appearance. The server is then restarted WITH the catalog on the SAME
 * port, and the Retry control recovers in place — the selection seeded in
 * localStorage before the outage applies without a reload.
 */

const PORT = 9332;

const DARK_CLASS = /(?:^| )dark(?:$| )/;

/** dracula dark variant (build-in/catalog/themes.json). */
const DRACULA_BG = "#282a36";
const DRACULA_TERMINAL_BG = "#20222b";
/** Fallback terminal palette (themeResolution.FALLBACK_TERMINAL_PALETTES dark). */
const FALLBACK_DARK_TERMINAL_BG = "#222222";

const SEEDED = JSON.stringify({
  v: 2,
  mode: "dark",
  theme: "dracula",
  iconTheme: "symbols",
});

test.describe("Appearance catalog degradation and recovery", () => {
  // Two server boots and a live retry flow share one test.
  test.setTimeout(60_000);

  let server: TtydHandle | null = null;

  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("degrades without a catalog and recovers in place after a retry", async ({
    page,
  }) => {
    server = await startTtyd({ port: PORT, catalog: false });

    // A stored non-default selection predates the outage (seeded before the
    // app scripts run, like a returning device).
    await page.addInitScript((payload) => {
      window.localStorage.setItem("ttyd-appearance", payload);
    }, SEEDED);
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`${server.origin}/?mode=session&rendererType=dom`);
    await page.waitForSelector("[data-control-cluster]", { timeout: 10000 });

    // The stored mode still applies, but chrome and terminal render the
    // defaults: no inline chrome tokens, the fallback terminal background.
    await expect(page.locator("html")).toHaveClass(DARK_CLASS);
    await expect.poll(() => inlineToken(page, "--background")).toBe("");
    await expect
      .poll(() => inlineToken(page, "--ttyd-term-bg"))
      .toBe(FALLBACK_DARK_TERMINAL_BG);

    // File glyphs fall back to the kit sprite — no catalog <img> at all.
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const tree = page.getByRole("tree", { name: "Workspace files" });
    await expect(tree).toBeVisible();
    const readme = tree.locator('[role="treeitem"][title="readme.md"]');
    await expect(readme).toBeVisible();
    await expect(readme.locator("img")).toHaveCount(0);
    await expect(readme.locator('use[href="#kit-file-2"]')).toBeVisible();

    // Settings explains the degradation and offers a retry…
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("tab", { name: "Appearance" }).click();
    await expect(
      page.getByText(/theme catalog could not be loaded/i),
    ).toBeVisible();
    const retry = page.getByRole("button", { name: "Retry", exact: true });
    await expect(retry).toBeVisible();

    // …and the stored selection is not lost by the outage.
    expect(
      await page.evaluate(() => localStorage.getItem("ttyd-appearance")),
    ).toContain("dracula");

    // Restart semantics: the server comes back WITH the catalog on the same
    // port while the app stays loaded.
    await server.stop();
    server = null;
    await waitForPortFree(PORT);
    server = await startTtyd({ port: PORT, catalog: true });

    // Retry recovers in place: the catalog appears and the stored selection
    // applies — no reload.
    await retry.click();
    await expect(
      page.getByRole("button", { name: "Dracula theme" }),
    ).toBeVisible();
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);
    await expect
      .poll(() => inlineToken(page, "--ttyd-term-bg"))
      .toBe(DRACULA_TERMINAL_BG);
    await expect(
      page.getByRole("button", { name: "Dracula theme" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("radio", { name: "Symbols icon theme" }),
    ).toHaveAttribute("aria-checked", "true");

    // File glyphs repaint to the catalog assets.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(readme.locator("img").first()).toHaveAttribute(
      "src",
      /\/api\/appearance\/icons\/symbols\/readme$/,
    );

    // And the recovered state survives a reload.
    await page.reload();
    await page.waitForSelector("[data-control-cluster]");
    await expect(page.locator("html")).toHaveClass(DARK_CLASS);
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);
  });
});
