import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { createSession, waitForTerminalConnected } from "./helpers";

/**
 * The Settings dialog's section flows against the real backend
 * (change add-settings-dialog-sections, task 8.1): a rebound chord used by
 * both the shell and the terminal, a suffix routed to real vim in a new PTY,
 * an engine edited through the server registry route, and a discovered skill
 * enabled for this device.
 *
 * The run-prompt side of task 8.1 (the bounded skills index prepended to a
 * composed prompt) is covered by the Rust route tests
 * (`src/agent/routes.rs::runs_prepend_*`) because the e2e engine replays a
 * fixture stream and never sees a prompt it could echo back.
 */

const VIM_FILE_ABS = path.resolve(
  import.meta.dirname,
  "fixtures",
  "settings-vim.txt",
);
const SKILL_DIR = path.resolve(
  import.meta.dirname,
  "..",
  ".agents",
  "skills",
  "e2e-settings-skill",
);

async function openSettings(page: Page, tab: string) {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("tab", { name: tab }).click();
}

test.describe("Settings sections", () => {
  test("a rebound chord opens find in the terminal and the default no longer does", async ({
    page,
  }) => {
    await page.goto("/?mode=session&rendererType=dom");
    await createSession(page, "settings-hotkey");
    await waitForTerminalConnected(page);

    await openSettings(page, "Hotkeys");
    await page.getByRole("button", { name: "Change Find in terminal" }).click();
    // The recorder listens in the capture phase on window; any chord with a
    // real modifier is accepted. Ctrl+Shift+F is the workspace search view's
    // default chord since add-workspace-content-search and the rebind guard
    // refuses duplicates, so this test binds a free chord instead.
    await page.keyboard.press("Control+Shift+G");
    await expect(page.getByTestId("settings-hotkeys")).toContainText(
      "Ctrl+Shift+G",
    );
    // Persisted per device under the documented key.
    const stored = await page.evaluate(() =>
      localStorage.getItem("ttyd-hotkeys"),
    );
    expect(stored).toContain("terminal.find");

    // Close the dialog and use the new chord on the live terminal.
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.locator(".xterm-helper-textarea:visible").first().click();
    await page.keyboard.press("Control+Shift+G");
    await expect(page.getByRole("search")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("search")).not.toBeVisible();

    // The old default is gone: it now reaches the PTY instead.
    await page.keyboard.press("Control+f");
    await expect(page.getByRole("search")).not.toBeVisible();
  });

  test("a suffix routed to vim opens the file in a new terminal", async ({
    page,
  }) => {
    test.setTimeout(30_000);
    mkdirSync(path.dirname(VIM_FILE_ABS), { recursive: true });
    writeFileSync(VIM_FILE_ABS, "settings vim fixture\n", "utf-8");
    try {
      await page.goto("/?mode=session&rendererType=dom");

      await openSettings(page, "Files");
      await page.getByLabel("Suffix or file name").fill("settings-vim.txt");
      await page.getByLabel("Editor", { exact: true }).selectOption("vim");
      await page.getByRole("button", { name: "Add rule" }).click();
      await expect(page.getByLabel("Remove settings-vim.txt")).toBeVisible();
      await page.keyboard.press("Escape");

      // Open it from the tree: the rule wins over the Monaco fallback. Rows
      // carry inline action buttons whose labels join the accessible name, so
      // select by the row's stable workspace-relative `data-path`.
      await page.getByRole("button", { name: "Files" }).click();
      const tree = page.getByRole("tree", { name: "Workspace files" });
      await tree.locator('[data-path="e2e"]').click();
      await tree.locator('[data-path="e2e/fixtures"]').click();
      await tree.locator('[data-path="e2e/fixtures/settings-vim.txt"]').click();

      // A vim-named session tab appears and its terminal draws the buffer.
      const tab = page.locator(
        '[data-zone-tab^="terminal::vim-settings-vim.txt"]',
      );
      await expect(tab.first()).toBeVisible();
      await expect(page.locator(".xterm-rows:visible").first()).toContainText(
        "settings vim fixture",
        { timeout: 15000 },
      );
      // Opening the same file again reuses that session instead of spawning a
      // second vim on the same buffer.
      await page.getByRole("button", { name: "Files", exact: true }).click();
      const fileRow = tree.locator(
        '[data-path="e2e/fixtures/settings-vim.txt"]',
      );
      if (!(await fileRow.isVisible())) {
        await tree.locator('[data-path="e2e"]').click();
        await tree.locator('[data-path="e2e/fixtures"]').click();
      }
      await fileRow.click();
      await expect(tab).toHaveCount(1);

      // The vim session outlives a reload: the tab comes back and the
      // terminal reattaches to the still-running PTY.
      await page.reload();
      await page.waitForSelector("[data-control-cluster]");
      await expect(tab.first()).toBeVisible();
      await expect(page.locator(".xterm-rows:visible").first()).toContainText(
        "settings vim fixture",
        { timeout: 15000 },
      );
    } finally {
      rmSync(VIM_FILE_ABS, { force: true });
    }
  });

  test("an engine edit saves through the server route and reports the API key presence", async ({
    page,
  }) => {
    await page.goto("/?mode=session&rendererType=dom");
    await openSettings(page, "Agents");

    const card = page.getByRole("region", { name: "Engine dsh-headless" });
    await expect(card).toBeVisible();
    // Legacy document: no models/baseUrl/apiKeyEnv yet — presence reads as
    // "no key configured" and never shows a value.
    await expect(card.getByText("no key configured")).toBeVisible();

    await card
      .getByLabel("Models (comma separated; first is the default)")
      .fill("e2e-fast, e2e-thorough");
    await card.getByLabel("Base URL (optional)").fill("https://api.e2e.test");
    await card.getByLabel("API key variable").fill("TTYX_E2E_KEY");
    await expect(page.getByTestId("agents-dirty")).toBeVisible();

    const put = page.waitForRequest(
      (request) =>
        request.method() === "PUT" &&
        request.url().includes("/api/agent/engines"),
    );
    await page.getByRole("button", { name: "Save" }).click();
    const response = await (await put).response();
    expect(response?.status()).toBe(200);
    await expect(page.getByTestId("agents-dirty")).toHaveCount(0);

    // The listing the dialog re-reads carries the new fields, and the saved
    // reference is a `${secret:NAME}` value the server resolves at spawn time
    // — the dialog only knows the variable name and whether it is set.
    await page.reload();
    await page.waitForSelector("[data-control-cluster]");
    await openSettings(page, "Agents");
    const reloaded = page.getByRole("region", { name: "Engine dsh-headless" });
    await expect(
      reloaded.getByLabel("Models (comma separated; first is the default)"),
    ).toHaveValue("e2e-fast, e2e-thorough");
    await expect(reloaded.getByText("unset", { exact: true })).toBeVisible();
  });

  test("the LSP section explains the empty registry served without --lsp-config", async ({
    page,
  }) => {
    await page.goto("/?mode=session&rendererType=dom");
    // The shared Playwright server runs without --lsp-config, so the registry
    // is empty: the catalog route stays mounted and answers `{"servers":[]}`.
    await openSettings(page, "LSP");

    const empty = page.getByTestId("lsp-empty");
    await expect(empty).toBeVisible();
    await expect(empty).toContainText("No language servers are configured");
    // No presets are served, so there are no rows to toggle.
    await expect(page.locator('[data-testid^="lsp-row-"]')).toHaveCount(0);
    // The registry is server configuration: the section is read-only.
    await expect(page.getByRole("switch")).toHaveCount(0);
  });

  test("a discovered skill can be enabled for this device", async ({
    page,
  }) => {
    mkdirSync(SKILL_DIR, { recursive: true });
    writeFileSync(
      path.join(SKILL_DIR, "SKILL.md"),
      "---\nname: E2E Settings Skill\ndescription: Listed by the settings dialog.\n---\n\nBody.\n",
      "utf-8",
    );
    try {
      await page.goto("/?mode=session&rendererType=dom");
      await openSettings(page, "Skills");

      const checkbox = page.getByRole("checkbox", {
        name: "Enable E2E Settings Skill",
      });
      await expect(checkbox).toBeVisible();
      await checkbox.click();
      await expect(page.getByTestId("skills-summary")).toContainText(
        "1 skill enabled",
      );
      const stored = await page.evaluate(() =>
        localStorage.getItem("ttyd-skills-enabled"),
      );
      expect(stored).toContain("e2e-settings-skill");

      // Disable all clears the device's list without touching the server.
      await page.getByRole("button", { name: "Disable all" }).click();
      await expect(page.getByTestId("skills-summary")).toContainText(
        "No skills are enabled",
      );
    } finally {
      rmSync(path.dirname(SKILL_DIR), { recursive: true, force: true });
    }
  });
});

test.describe("Settings keyboard access (task 8.3)", () => {
  test.afterEach(() => {
    rmSync(path.dirname(SKILL_DIR), { recursive: true, force: true });
  });

  test("tab list, chord capture, toggles and the dirty guard work without a pointer", async ({
    page,
  }) => {
    mkdirSync(SKILL_DIR, { recursive: true });
    writeFileSync(
      path.join(SKILL_DIR, "SKILL.md"),
      "---\nname: Keyboard Skill\ndescription: Keyboard access fixture.\n---\n",
      "utf-8",
    );
    await page.goto("/?mode=session&rendererType=dom");
    const opener = page.getByRole("button", { name: "Settings", exact: true });
    await opener.focus();
    await page.keyboard.press("Enter");

    const appearance = page.getByRole("tab", { name: "Appearance" });
    await expect(appearance).toHaveAttribute("aria-selected", "true");
    // Roving tabindex: exactly the selected tab is in the tab order.
    await expect(appearance).toHaveAttribute("tabindex", "0");

    // Arrow keys move and activate; Home/End jump to the ends.
    await appearance.focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.getByRole("tab", { name: "Features" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(appearance).toHaveAttribute("tabindex", "-1");
    await page.keyboard.press("End");
    await expect(page.getByRole("tab", { name: "Skills" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.keyboard.press("Home");
    await expect(appearance).toHaveAttribute("aria-selected", "true");

    // A toggle flips with the keyboard alone: the Skills checkbox takes
    // Space (the kit Checkbox is a real button with checkbox semantics).
    await page.getByRole("tab", { name: "Skills" }).focus();
    await page.keyboard.press("Enter");
    const skillToggle = page.getByRole("checkbox", {
      name: /^Enable Keyboard/,
    });
    await skillToggle.focus();
    await expect(skillToggle).not.toBeChecked();
    await page.keyboard.press("Space");
    await expect(skillToggle).toBeChecked();
    await page.keyboard.press("Space");
    await expect(skillToggle).not.toBeChecked();

    // Chord capture: start recording, Escape leaves the binding alone.
    await page.getByRole("tab", { name: "Hotkeys" }).focus();
    await page.keyboard.press("Enter");
    const change = page.getByRole("button", {
      name: "Change Find in terminal",
    });
    await change.focus();
    await page.keyboard.press("Enter");
    await expect(change).toHaveText("Cancel");
    await page.keyboard.press("Escape");
    await expect(change).toHaveText("Change");
    await expect(page.getByTestId("settings-hotkeys")).toContainText("Ctrl+F");

    // Dirty guard: editing then Escape asks; Escape again keeps editing and
    // leaves the section (and the draft) in place.
    await page.getByRole("tab", { name: "Agents" }).focus();
    await page.keyboard.press("Enter");
    const models = page.getByLabel(
      "Models (comma separated; first is the default)",
    );
    await models.focus();
    await page.keyboard.type("keyboard-model");
    await expect(page.getByTestId("agents-dirty")).toBeVisible();

    await page.keyboard.press("Escape");
    const guard = page.getByRole("dialog", {
      name: "Discard unsaved changes?",
    });
    await expect(guard).toBeVisible();
    await expect(guard.getByRole("button", { name: "Discard" })).toBeVisible();
    await expect(
      guard.getByRole("button", { name: "Keep editing" }),
    ).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(guard).toHaveCount(0);
    // Keep editing: Settings stays open on Agents with the draft intact.
    await expect(page.getByRole("tab", { name: "Agents" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(models).toHaveValue(/keyboard-model/);
    await expect(page.getByTestId("agents-dirty")).toBeVisible();

    // Switching tabs with the keyboard asks too; discarding from the guard
    // drops the edit and lands on the requested section.
    await page.getByRole("tab", { name: "Files" }).focus();
    await page.keyboard.press("Enter");
    const again = page.getByRole("dialog", {
      name: "Discard unsaved changes?",
    });
    await expect(again).toBeVisible();
    await again.getByRole("button", { name: "Discard" }).focus();
    await page.keyboard.press("Enter");
    await expect(again).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Files" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });
});

test.describe("Rollback (task 8.4)", () => {
  test("removing the new device keys restores every section default", async ({
    page,
  }) => {
    await page.goto("/?mode=session&rendererType=dom");

    // Make one change per client-owned section. (Control+Shift+G, not the
    // now-defaulted workspace search chord — see the hotkey test above.)
    await openSettings(page, "Hotkeys");
    await page.getByRole("button", { name: "Change Find in terminal" }).click();
    await page.keyboard.press("Control+Shift+G");
    await page.getByRole("tab", { name: "Files" }).click();
    await page.getByLabel("Default open area").selectOption("bottom");
    await page.getByLabel("Suffix or file name").fill("rollback-scope");
    await page.getByRole("button", { name: "Add rule" }).click();
    await expect(page.getByLabel("Remove rollback-scope")).toBeVisible();

    // A user (or a downgrade) drops this change's keys.
    await page.evaluate(() => {
      for (const key of [
        "ttyd-hotkeys",
        "ttyd-file-routing",
        "ttyd-skills-enabled",
      ]) {
        localStorage.removeItem(key);
      }
    });
    await page.reload();
    await page.waitForSelector("[data-control-cluster]");

    // Every section reads its defaults again.
    await openSettings(page, "Hotkeys");
    await expect(page.getByTestId("hotkey-row-terminal.find")).toContainText(
      "Ctrl+F",
    );
    await page.getByRole("tab", { name: "Files" }).click();
    await expect(page.getByLabel("Default open area")).toHaveValue("right");
    await expect(page.getByLabel("Remove rollback-scope")).toHaveCount(0);
    await expect(page.getByTestId("settings-files")).toContainText(
      "No rules yet",
    );
  });
});
