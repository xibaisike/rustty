// Real end-to-end coverage of the dock status bar's LSP item (change
// add-dock-status-bar, task 6.1): against a private rustty booted with
// --lsp-config, the item follows the opened file connecting -> ready, its
// menu restarts and stops the session, a second file of the same type opens
// no session while stopped, start reattaches the open editors, and the
// session log stays readable across all of it. The bar's seat beneath the
// workspace row is measured in the page, not assumed from the DOM order.
//
// Like lsp.spec.ts, this boots its own server (the shared webServer runs
// without --lsp-config) and skips when the binary, the app bundle, the stub
// fixture, or `node` on the server's PATH is missing.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { chromium, expect, test } from "@playwright/test";
import {
  DIST_DIR,
  isProcessAlive,
  LSP_STUB_SCRIPT,
  type LspTtydHandle,
  readStubPid,
  startLspTtyd,
  TTYD_BIN,
} from "./lsp-server";

// A dev box may have no Playwright browser download; the installed Google
// Chrome runs the same spec there. CI keeps the suite's own chromium.
test.use(existsSync(chromium.executablePath()) ? {} : { channel: "chrome" });

/** Live stub children the server is running (pgrep exits 1 when none match). */
function stubChildCount(): number {
  try {
    const out = execFileSync("pgrep", ["-f", "lsp-stub.mjs"], {
      encoding: "utf8",
    });
    return out.trim().split("\n").filter(Boolean).length;
  } catch {
    return 0;
  }
}

test("the LSP item follows the file through restart, stop, and start", async ({
  page,
}) => {
  test.skip(!existsSync(TTYD_BIN), "target/debug/rustty is missing");
  test.skip(
    !existsSync(path.join(DIST_DIR, "index.html")),
    "packages/app/dist is missing",
  );
  test.skip(!existsSync(LSP_STUB_SCRIPT), "the LSP stub fixture is missing");
  test.setTimeout(180_000);

  const started: LspTtydHandle = await startLspTtyd();
  test.skip(
    started.detected === null,
    "node is not on the server's PATH, so the LSP preset cannot be detected",
  );
  const sockets: string[] = [];
  page.on("websocket", (ws) => {
    if (ws.url().includes("/ws/lsp")) sockets.push(ws.url());
  });
  const item = page.locator('[data-status-bar-item="lsp"]');
  const menu = page.getByRole("menu");

  try {
    await page.goto(`${started.origin}/?mode=session&rendererType=dom`);
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await expect(
      page.getByRole("tree", { name: "Workspace files" }),
    ).toBeVisible();
    await page.locator('[role="treeitem"][title="src"]').click();
    await page.locator('[role="treeitem"][title="src/main.rs"]').click();

    // connecting -> ready: every label the item shows on the way up.
    const labels: string[] = [];
    const deadline = Date.now() + 45_000;
    for (;;) {
      const label = await item.getAttribute("aria-label").catch(() => null);
      if (label !== null && labels[labels.length - 1] !== label) {
        labels.push(label);
      }
      if (label === "Stub LSP: ready" || Date.now() > deadline) break;
      await page.waitForTimeout(40);
    }
    expect(labels).toContain("Stub LSP: connecting");
    expect(labels[labels.length - 1]).toBe("Stub LSP: ready");
    await expect(page.locator(".view-lines").first()).toContainText("fn main");

    // The bar is the shell's floor: beneath the row, outside the zone system.
    const layout = await page.evaluate(() => {
      const bar = document.querySelector("[data-status-bar]");
      const row = document.querySelector("[data-workspace-row]");
      const box = (el: Element | null) => {
        const rect = el?.getBoundingClientRect();
        return rect ? { top: rect.top, bottom: rect.bottom } : null;
      };
      return {
        bar: box(bar),
        row: box(row),
        barParentIsShell:
          bar?.parentElement === document.querySelector(".ttyd-shell"),
        barInRow: row?.contains(bar) ?? null,
      };
    });
    expect(layout.barParentIsShell).toBe(true);
    expect(layout.barInRow).toBe(false);
    expect((layout.bar as { top: number }).top).toBeGreaterThanOrEqual(
      (layout.row as { bottom: number }).bottom - 1,
    );

    await expect
      .poll(() => readStubPid(started.pidFile), { timeout: 20_000 })
      .not.toBeNull();
    const firstPid = readStubPid(started.pidFile) as number;
    expect(isProcessAlive(firstPid)).toBe(true);
    expect(sockets).toHaveLength(1);

    // The menu carries the session's log beside the actions.
    await item.click();
    await expect(menu).toBeVisible();
    await expect(menu.getByTestId("lsp-log")).toContainText("lsp-stub: ready");

    // Restart: a replacement socket and child, the old child reaped.
    await menu.getByRole("menuitem", { name: "Restart server" }).click();
    await expect.poll(() => sockets.length, { timeout: 20_000 }).toBe(2);
    await expect(item).toHaveAttribute("aria-label", "Stub LSP: ready", {
      timeout: 45_000,
    });
    await expect
      .poll(() => readStubPid(started.pidFile), { timeout: 20_000 })
      .not.toBe(firstPid);
    const secondPid = readStubPid(started.pidFile) as number;
    expect(isProcessAlive(secondPid)).toBe(true);
    expect(isProcessAlive(firstPid)).toBe(false);

    // Stop: the child dies and the item says so.
    await item.click();
    await menu.getByRole("menuitem", { name: "Stop server" }).click();
    await expect(item).toHaveAttribute("aria-label", "Stub LSP: stopped", {
      timeout: 20_000,
    });
    await expect
      .poll(() => isProcessAlive(secondPid), { timeout: 20_000 })
      .toBe(false);

    // Another file of the same type opens no session while stopped.
    await page.locator('[role="treeitem"][title="src/target.rs"]').click();
    await expect(
      page.locator(".view-lines").filter({ hasText: "target_fn" }).first(),
    ).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(1000);
    expect(sockets).toHaveLength(2);
    expect(readStubPid(started.pidFile)).toBe(secondPid);
    await expect(item).toHaveAttribute("aria-label", "Stub LSP: stopped");

    // Start: the open editors reattach. Each acquires, so provisional
    // sessions may open one socket per editor before their roots merge them.
    await item.click();
    await menu.getByRole("menuitem", { name: "Start server" }).click();
    await expect
      .poll(() => sockets.length, { timeout: 20_000 })
      .toBeGreaterThanOrEqual(3);
    await expect(item).toHaveAttribute("aria-label", "Stub LSP: ready", {
      timeout: 45_000,
    });
    await expect
      .poll(() => readStubPid(started.pidFile), { timeout: 20_000 })
      .not.toBe(secondPid);
    expect(isProcessAlive(readStubPid(started.pidFile) as number)).toBe(true);

    // The log survived the stop and is readable again; Escape hands focus back.
    await item.click();
    await expect(menu.getByTestId("lsp-log")).toContainText("lsp-stub: ready");
    await page.keyboard.press("Escape");
    await expect(item).toBeFocused();

    // One session serves both editors: the merge left a single child behind.
    await expect.poll(() => stubChildCount(), { timeout: 20_000 }).toBe(1);
    const attached = await page.evaluate(() => {
      const monaco = (
        window as unknown as {
          monaco?: {
            editor: {
              getEditors(): unknown[];
              getModelMarkers(filter: Record<string, unknown>): {
                owner: string;
              }[];
            };
          };
        }
      ).monaco;
      return {
        editors: monaco?.editor.getEditors().length ?? 0,
        lspMarkers:
          monaco?.editor
            .getModelMarkers({})
            .filter((marker) => marker.owner === "lsp").length ?? 0,
      };
    });
    expect(attached.editors).toBe(2);
    expect(attached.lspMarkers).toBeGreaterThan(0);
  } finally {
    await started.stop();
  }
});
