import { expect, type Page, test } from "@playwright/test";
import { createSession, waitForTerminalConnected } from "./helpers";
import {
  computedToken,
  inlineToken,
  startTtyd,
  type TtydHandle,
} from "./theme-catalog-server";

/**
 * Settings → Appearance against the server-provided theme catalog (change
 * register-builtin-theme-catalog, task 7.1). The shared e2e server on :9210
 * intentionally runs WITHOUT --themes-dir, so this spec boots its own ttyd
 * with the generated catalog (--themes-dir build-in/catalog) on a dedicated
 * port and navigates with absolute URLs.
 *
 * The asserted values come from build-in/catalog/themes.json (dracula is
 * dark-only): dark chrome --background #282a36, dark terminal background
 * #20222b (pre-dimmed per design D4). The kit's own dark --background is
 * #120f0e, and the default theme (terax-default) inherits the kit blocks, so
 * it publishes no inline tokens at all — inline "" IS the default marker.
 */

const PORT = 9331;

const DARK_CLASS = /(?:^| )dark(?:$| )/;

/** dracula dark variant (build-in/catalog/themes.json). */
const DRACULA_BG = "#282a36";
const DRACULA_TERMINAL_BG = "#20222b";
/** terax-default variants (the catalog default; light == the kit-era palette). */
const DEFAULT_LIGHT_TERMINAL_BG = "#f8f9fa";
const DEFAULT_DARK_TERMINAL_BG = "#222222";

async function openAppearance(page: Page) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const tab = page.getByRole("tab", { name: "Appearance" });
  await tab.waitFor();
  await tab.click();
}

test.describe("Appearance settings (theme catalog)", () => {
  let server: TtydHandle;

  test.beforeAll(async () => {
    server = await startTtyd({ port: PORT, catalog: true });
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test.beforeEach(async ({ page }) => {
    // Playwright's emulated scheme defaults to light; make it explicit so
    // System mode derives a light appearance deterministically.
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto(`${server.origin}/?mode=session&rendererType=dom`);
    await page.waitForSelector("[data-control-cluster]", { timeout: 10000 });
  });

  test("selecting a theme and icon theme applies chrome, terminal, and file glyphs", async ({
    page,
  }) => {
    // Session spawn + live terminal assertion on top of the settings flow.
    test.setTimeout(30_000);
    const name = `appearance-live-${Date.now()}`;
    await createSession(page, name);
    await waitForTerminalConnected(page);

    // Default theme in light mode: no inline chrome tokens — the kit's
    // static blocks are authoritative.
    expect(await inlineToken(page, "--background")).toBe("");

    await openAppearance(page);
    // Dracula is dark-only; pick dark mode first so its own variant applies.
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    const kitDarkBackground = await computedToken(page, "--background");
    expect(kitDarkBackground).not.toBe(DRACULA_BG);

    await page.getByRole("button", { name: "Dracula theme" }).click();
    await page.getByRole("radio", { name: "Symbols icon theme" }).click();

    // Chrome: the variant's tokens land as inline custom properties on the
    // root and visibly replace the kit default.
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);
    await expect
      .poll(() => computedToken(page, "--background"))
      .toBe(DRACULA_BG);
    // Terminal palette: published for the CSS and applied to the live
    // terminal in place (no reconnect or remount).
    await expect
      .poll(() => inlineToken(page, "--ttyd-term-bg"))
      .toBe(DRACULA_TERMINAL_BG);
    await expect
      .poll(() => page.evaluate(() => window.term?.options.theme?.background))
      .toBe(DRACULA_TERMINAL_BG);
    await expect(
      page.locator(
        `[data-zone-tabs="center"] [data-zone-tab="terminal::${name}"]`,
      ),
    ).toBeVisible();
    await expect(page.locator(".xterm-screen:visible").first()).toBeVisible();

    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // File glyphs: readme.md resolves through symbols' fileNames rule and
    // src/ through folderNames; both paint the catalog's own assets.
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const tree = page.getByRole("tree", { name: "Workspace files" });
    await expect(tree).toBeVisible();
    const readme = tree.locator('[role="treeitem"][title="readme.md"]');
    await expect(readme).toBeVisible();
    await expect(readme.locator("img").first()).toHaveAttribute(
      "src",
      /\/api\/appearance\/icons\/symbols\/readme$/,
    );
    const srcFolder = tree.locator('[role="treeitem"][title="src"]');
    await expect(srcFolder.locator("img").first()).toHaveAttribute(
      "src",
      /\/api\/appearance\/icons\/symbols\/folder-orange-code$/,
    );
  });

  test("the selection persists across a reload", async ({ page }) => {
    await openAppearance(page);
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page.getByRole("button", { name: "Dracula theme" }).click();
    await page.getByRole("radio", { name: "Symbols icon theme" }).click();
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);

    // The v2 payload is what the next start reads.
    const stored = await page.evaluate(() =>
      localStorage.getItem("ttyd-appearance"),
    );
    expect(JSON.parse(stored ?? "")).toEqual({
      v: 2,
      mode: "dark",
      theme: "dracula",
      iconTheme: "symbols",
    });

    await page.reload();
    await page.waitForSelector("[data-control-cluster]");

    // The stored selection applies as soon as the catalog lands — before any
    // visit to the settings dialog.
    await expect(page.locator("html")).toHaveClass(DARK_CLASS);
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);
    await expect
      .poll(() => inlineToken(page, "--ttyd-term-bg"))
      .toBe(DRACULA_TERMINAL_BG);

    // …and the picker marks both selections accessibly.
    await openAppearance(page);
    await expect(
      page.getByRole("button", { name: "Dracula theme" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByRole("radio", { name: "Symbols icon theme" }),
    ).toHaveAttribute("aria-checked", "true");
    await page.keyboard.press("Escape");

    // Glyphs follow the restored icon theme as well.
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const readme = page
      .getByRole("tree", { name: "Workspace files" })
      .locator('[role="treeitem"][title="readme.md"]');
    await expect(readme.locator("img").first()).toHaveAttribute(
      "src",
      /\/api\/appearance\/icons\/symbols\/readme$/,
    );
  });

  test("a dark-only theme falls back to the default as a whole in light mode", async ({
    page,
  }) => {
    await openAppearance(page);
    await page.getByRole("radio", { name: "Dark", exact: true }).click();
    await page.getByRole("button", { name: "Dracula theme" }).click();
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);

    // The card marks the missing light variant.
    const card = page.getByRole("button", { name: "Dracula theme" });
    await expect(card.getByText(/falls back to Default/)).toBeVisible();

    // Switching to light re-resolves: chrome and terminal fall back together
    // to the default theme's light values — no dracula color left in either.
    await page.getByRole("radio", { name: "Light", exact: true }).click();
    await expect(page.locator("html")).not.toHaveClass(DARK_CLASS);
    await expect.poll(() => inlineToken(page, "--background")).toBe("");
    await expect
      .poll(() => inlineToken(page, "--ttyd-term-bg"))
      .toBe(DEFAULT_LIGHT_TERMINAL_BG);
  });

  test("the theme filter narrows and restores the catalog", async ({
    page,
  }) => {
    await openAppearance(page);
    const cards = page.locator(".ttyd-settings__theme");
    await expect(cards.first()).toBeVisible();
    const total = await cards.count();
    expect(total).toBeGreaterThan(1);

    const filter = page.getByRole("searchbox", { name: "Filter themes" });
    await filter.fill("dracula");
    await expect(cards).toHaveCount(1);
    await expect(
      page.getByRole("button", { name: "Dracula theme" }),
    ).toBeVisible();

    await filter.fill("");
    await expect(cards).toHaveCount(total);
  });

  test("unknown stored ids fall back per dimension without losing the mode", async ({
    page,
  }) => {
    await page.evaluate(
      (payload) => {
        window.localStorage.setItem("ttyd-appearance", payload);
      },
      JSON.stringify({
        v: 2,
        mode: "dark",
        theme: "user:gone",
        iconTheme: "gone-too",
      }),
    );

    await page.reload();
    await page.waitForSelector("[data-control-cluster]");

    // The mode still applies; each unknown dimension renders its default:
    // the default theme publishes no chrome tokens, and its dark terminal
    // background applies.
    await expect(page.locator("html")).toHaveClass(DARK_CLASS);
    await expect.poll(() => inlineToken(page, "--background")).toBe("");
    await expect
      .poll(() => inlineToken(page, "--ttyd-term-bg"))
      .toBe(DEFAULT_DARK_TERMINAL_BG);

    // The unknown icon-theme id resolves to the catalog default (webstorm):
    // readme.md paints the webstorm markdown glyph.
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const readme = page
      .getByRole("tree", { name: "Workspace files" })
      .locator('[role="treeitem"][title="readme.md"]');
    await expect(readme.locator("img").first()).toHaveAttribute(
      "src",
      /\/api\/appearance\/icons\/webstorm\/markdown$/,
    );
  });

  test("a v1 payload migrates to the equivalent catalog ids", async ({
    page,
  }) => {
    await page.evaluate(
      (payload) => {
        window.localStorage.setItem("ttyd-appearance", payload);
      },
      JSON.stringify({
        v: 1,
        mode: "dark",
        family: "builtin:dracula",
        iconTheme: "builtin:simple",
      }),
    );

    await page.reload();
    await page.waitForSelector("[data-control-cluster]");

    // builtin:dracula → dracula, mode preserved.
    await expect(page.locator("html")).toHaveClass(DARK_CLASS);
    await expect.poll(() => inlineToken(page, "--background")).toBe(DRACULA_BG);

    await openAppearance(page);
    await expect(
      page.getByRole("button", { name: "Dracula theme" }),
    ).toHaveAttribute("aria-pressed", "true");
    // builtin:simple has no manifest; it migrates to the catalog default.
    await expect(
      page.getByRole("radio", { name: "WebStorm icon theme" }),
    ).toHaveAttribute("aria-checked", "true");
  });
});
