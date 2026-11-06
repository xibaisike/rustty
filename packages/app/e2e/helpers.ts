import { expect, type Page } from "@playwright/test";

export async function waitForTerminal(page: Page) {
  const hasSessionPanes =
    (await page.locator(".ttyd-sidebar-panel").count()) > 0;
  if (hasSessionPanes) {
    // Docked panes can stack hidden widgets (inactive tabs); wait for the
    // one that is actually on screen.
    await page
      .locator(".xterm-screen:visible")
      .first()
      .waitFor({ state: "visible" });
  } else {
    await page
      .locator(".xterm-screen:visible")
      .first()
      .waitFor({ state: "visible" });
  }
}

export async function waitForTerminalConnected(page: Page) {
  await waitForTerminal(page);
  await expect(page.locator(".xterm-rows:visible").first()).toBeVisible({
    timeout: 5000,
  });
  const overlay = page.locator(".xterm-overlay");
  if ((await overlay.count()) > 0) {
    await expect(overlay).not.toContainText("Reconnect", { timeout: 5000 });
  }
}

export async function typeInTerminal(
  page: Page,
  text: string,
  paneId?: string,
) {
  // Multi-pane workspace: keep-alive panes stack hidden terminals; the
  // helper textarea itself is size-zero, so scope by the visible pane
  // wrapper (or an explicit pane id) instead of a visibility filter.
  const textarea = paneId
    ? page.locator(
        `.ttyd-pane[data-pane-id="${paneId}"] .xterm-helper-textarea`,
      )
    : page
        .locator(
          ".ttyd-pane:not(.ttyd-pane--hidden) .xterm-helper-textarea, #terminal-container .xterm-helper-textarea",
        )
        .first();
  await textarea.focus();
  const delay = process.env.PWDEBUG ? 50 : 0;
  await textarea.pressSequentially(text, { delay });
}

/** Type a shell command into the visible terminal and run it. */
export async function runInTerminal(
  page: Page,
  command: string,
  paneId?: string,
) {
  await typeInTerminal(page, command, paneId);
  // Keyboard, not the textarea locator: keep-alive panes leave several
  // helper textareas in the DOM, and only the focused one takes the key.
  await page.keyboard.press("Enter");
}

export async function createSession(page: Page, name: string) {
  await page.evaluate(async (sessionName: string) => {
    try {
      await fetch(`/api/sessions/${encodeURIComponent(sessionName)}`, {
        method: "DELETE",
      });
    } catch {
      // ignore cleanup errors in tests
    }
  }, name);
  const input = page.getByRole("textbox", {
    name: "Session name",
    exact: true,
  });
  await input.fill(name);
  await page.getByRole("button", { name: "New", exact: true }).click();
}

export async function waitForWs(page: Page) {
  await page.waitForEvent("websocket", (ws) => ws.url().includes("/ws"));
}

export async function expectTerminalOutput(
  page: Page,
  text: string,
  options: { timeout?: number } = {},
) {
  const { timeout = 5000 } = options;
  await expect(page.locator(".xterm-rows")).toContainText(text, { timeout });
}
