import { existsSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import {
  DIST_DIR,
  isProcessAlive,
  LSP_STUB_SCRIPT,
  type LspTtydHandle,
  readStubPid,
  startLspTtyd,
  TTYD_BIN,
} from "./lsp-server";

/**
 * Real end-to-end coverage of the LSP editor integration (change
 * add-lsp-editor-integration, task 8.1): ttyd spawns a configured language
 * server, the browser attaches it to the monaco editor for a claimed file,
 * the server's diagnostics land as editor markers, and closing the editor
 * (the last reference to the session) closes the socket — which kills and
 * reaps the child.
 *
 * The private server runs a deterministic Node language server
 * (`fixtures/lsp-stub.mjs`) instead of a heavyweight indexer so the
 * assertions are about the ttyx protocol path, not a toolchain's startup
 * time. Detection still goes through the real PATH catalog, so the spec
 * skips gracefully on a machine without `node` on the server's PATH.
 */

const TTYD_BIN_EXISTS = existsSync(TTYD_BIN);
const DIST_EXISTS = existsSync(path.join(DIST_DIR, "index.html"));
const STUB_EXISTS = existsSync(LSP_STUB_SCRIPT);

/** One marker as the page's monaco runtime reports it. */
interface SerializedMarker {
  owner: string;
  message: string;
  severity: number;
  source?: string;
}

/** The slice of the page's monaco runtime the navigation spec drives. */
interface E2eCodeEditor {
  setPosition(position: { lineNumber: number; column: number }): void;
  getPosition(): { lineNumber: number; column: number } | null;
  getModel(): { getValue(): string } | null;
  trigger(source: string, handlerId: string, payload: unknown): void;
  getDomNode(): HTMLElement | null;
  getScrolledVisiblePosition(position: {
    lineNumber: number;
    column: number;
  }): { top: number; left: number; height: number } | null;
}

type MonacoWindow = Window & {
  monaco?: {
    editor: {
      getEditors(): readonly E2eCodeEditor[];
      getModelMarkers(filter: Record<string, unknown>): SerializedMarker[];
    };
  };
};

test.describe("LSP editor integration", () => {
  let server: LspTtydHandle | null = null;

  test.afterEach(async () => {
    await server?.stop();
    server = null;
  });

  test("a detected language server publishes diagnostics and dies with the editor", async ({
    page,
  }) => {
    test.skip(
      !TTYD_BIN_EXISTS,
      "target/debug/rustty is missing — run cargo build --bin rustty",
    );
    test.skip(
      !DIST_EXISTS,
      "packages/app/dist is missing — run npm run build in packages/app",
    );
    test.skip(!STUB_EXISTS, "the LSP stub fixture is missing");
    test.setTimeout(90_000);

    const started: LspTtydHandle = await startLspTtyd();
    server = started;
    test.skip(
      started.detected === null,
      "node is not on the server's PATH, so the LSP preset cannot be detected",
    );

    await page.goto(`${started.origin}/?mode=session&rendererType=dom`);

    // The workspace tree is served from the throwaway --file-root.
    await page.getByRole("button", { name: "Files", exact: true }).click();
    const tree = page.getByRole("tree", { name: "Workspace files" });
    await expect(tree).toBeVisible();

    // Opening the claimed .rs file must acquire a session on /ws/lsp; set the
    // websocket listener up before the click that opens it.
    const lspSocket = page.waitForEvent("websocket", (ws) =>
      ws.url().includes("/ws/lsp"),
    );
    await page.locator('[role="treeitem"][title="src"]').click();
    await page.locator('[role="treeitem"][title="src/main.rs"]').click();
    await expect(page.locator(".monaco-editor").first()).toBeVisible();
    await expect(page.locator(".view-lines").first()).toContainText("fn main");

    const socket = await lspSocket;
    expect(socket.url()).toContain("preset=stub");
    expect(socket.url()).toContain(`path=${encodeURIComponent("src/main.rs")}`);

    // The stub publishes one error diagnostic on didOpen; the kit bridge turns
    // it into model markers with source + severity (Error = 8).
    const handle = await page.waitForFunction(
      (): SerializedMarker[] | null => {
        const runtime = (
          window as unknown as {
            monaco?: {
              editor: {
                getModelMarkers: (filter: Record<string, unknown>) => {
                  owner: string;
                  message: string;
                  severity: number;
                  source?: string;
                }[];
              };
            };
          }
        ).monaco;
        if (!runtime) return null;
        const markers = runtime.editor
          .getModelMarkers({})
          .filter((marker) => marker.owner === "lsp");
        return markers.length > 0
          ? markers.map((marker) => ({
              owner: marker.owner,
              message: marker.message,
              severity: marker.severity,
              source: marker.source,
            }))
          : null;
      },
      undefined,
      { timeout: 30_000 },
    );
    const markers = (await handle.jsonValue()) as SerializedMarker[];
    expect(
      markers.some(
        (marker) =>
          marker.source === "lsp-stub" &&
          marker.severity === 8 &&
          marker.message.includes("missing_symbol"),
      ),
    ).toBe(true);

    // The child is running while the editor is attached; the stub recorded
    // its own pid.
    await expect
      .poll(async () => readStubPid(started.pidFile), { timeout: 15_000 })
      .not.toBeNull();
    const childPid = await readStubPid(started.pidFile);
    expect(childPid).not.toBeNull();
    expect(isProcessAlive(childPid as number)).toBe(true);

    // Closing the editor tab is the last reference: the app closes the socket
    // and the bridge must kill + reap the child.
    await page.locator('[aria-label="Close main.rs"]').click();
    await expect(page.locator(".monaco-editor")).toHaveCount(0);
    await expect
      .poll(() => isProcessAlive(childPid as number), { timeout: 20_000 })
      .toBe(false);
  });

  test("go-to-definition navigates same-file and cross-file locations", async ({
    page,
  }) => {
    test.skip(
      !TTYD_BIN_EXISTS,
      "target/debug/rustty is missing — run cargo build --bin rustty",
    );
    test.skip(
      !DIST_EXISTS,
      "packages/app/dist is missing — run npm run build in packages/app",
    );
    test.skip(!STUB_EXISTS, "the LSP stub fixture is missing");
    test.setTimeout(90_000);

    const started: LspTtydHandle = await startLspTtyd();
    server = started;
    test.skip(
      started.detected === null,
      "node is not on the server's PATH, so the LSP preset cannot be detected",
    );

    await page.goto(`${started.origin}/?mode=session&rendererType=dom`);
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await expect(
      page.getByRole("tree", { name: "Workspace files" }),
    ).toBeVisible();
    await page.locator('[role="treeitem"][title="src"]').click();
    await page.locator('[role="treeitem"][title="src/main.rs"]').click();
    await expect(page.locator(".view-lines").first()).toContainText("fn main");

    // Markers prove the session bound and the definition provider registered.
    await page.waitForFunction(
      () =>
        (window as MonacoWindow).monaco?.editor
          .getModelMarkers({})
          .some((marker) => marker.owner === "lsp") ?? false,
      undefined,
      { timeout: 30_000 },
    );

    // Same-file: the cursor on `main` (line 1) jumps to the closing brace
    // (line 3) inside the same editor — no second tab. A plain Location
    // arrives as a collapsed position at the range start.
    await page.evaluate(() => {
      const editor = (window as MonacoWindow).monaco?.editor.getEditors()[0];
      editor?.setPosition({ lineNumber: 1, column: 4 });
      editor?.trigger("e2e", "editor.action.revealDefinition", {});
    });
    await page.waitForFunction(
      () => {
        const editor = (window as MonacoWindow).monaco?.editor.getEditors()[0];
        const position = editor?.getPosition();
        return position?.lineNumber === 3 && position.column === 1;
      },
      undefined,
      { timeout: 15_000 },
    );
    expect(
      await page.evaluate(
        () => (window as MonacoWindow).monaco?.editor.getEditors().length,
      ),
    ).toBe(1);

    // Cross-file: `missing_symbol` (line 2) resolves into src/target.rs; the
    // app opens that file's editor and reveals the server-reported position.
    await page.evaluate(() => {
      const editor = (window as MonacoWindow).monaco?.editor.getEditors()[0];
      editor?.setPosition({ lineNumber: 2, column: 22 });
      editor?.trigger("e2e", "editor.action.revealDefinition", {});
    });
    await expect(page.locator('[aria-label="Close target.rs"]')).toBeVisible({
      timeout: 15_000,
    });
    await page.waitForFunction(
      () => {
        const target = (window as MonacoWindow).monaco?.editor
          .getEditors()
          .find((editor) =>
            editor.getModel()?.getValue().includes("target_fn"),
          );
        const position = target?.getPosition();
        return position?.lineNumber === 1 && position.column === 8;
      },
      undefined,
      { timeout: 15_000 },
    );
  });

  test("import paths underline on hover and navigate on activation", async ({
    page,
  }) => {
    test.skip(
      !TTYD_BIN_EXISTS,
      "target/debug/rustty is missing — run cargo build --bin rustty",
    );
    test.skip(
      !DIST_EXISTS,
      "packages/app/dist is missing — run npm run build in packages/app",
    );
    test.skip(!STUB_EXISTS, "the LSP stub fixture is missing");
    test.setTimeout(90_000);

    const started: LspTtydHandle = await startLspTtyd();
    server = started;
    test.skip(
      started.detected === null,
      "node is not on the server's PATH, so the LSP preset cannot be detected",
    );

    await page.goto(`${started.origin}/?mode=session&rendererType=dom`);
    await page.getByRole("button", { name: "Files", exact: true }).click();
    await expect(
      page.getByRole("tree", { name: "Workspace files" }),
    ).toBeVisible();
    await page.locator('[role="treeitem"][title="src"]').click();
    await page.locator('[role="treeitem"][title="src/importer.ts"]').click();
    await expect(page.locator(".view-lines").first()).toContainText("./target");

    // Markers prove the session bound; the link provider then resolves the
    // first specifier through definition and monaco decorates it.
    await page.waitForFunction(
      () =>
        (window as MonacoWindow).monaco?.editor
          .getModelMarkers({})
          .some((marker) => marker.owner === "lsp") ?? false,
      undefined,
      { timeout: 30_000 },
    );
    await page.waitForFunction(
      () => document.querySelector(".monaco-editor .detected-link") !== null,
      undefined,
      { timeout: 15_000 },
    );

    // The unresolvable specifier stays plain text: no link decoration on
    // the "./missing" line.
    const missingIsPlain = await page.evaluate(() => {
      const lines = document.querySelectorAll(".monaco-editor .view-line");
      for (const line of lines) {
        if (line.textContent?.includes("./missing")) {
          return line.querySelector(".detected-link") === null;
        }
      }
      return false;
    });
    expect(missingIsPlain).toBe(true);

    // Ctrl+hover the middle of "./target": the whole specifier activates
    // the clickable-link underline.
    const point = await page.evaluate(() => {
      const editor = (window as MonacoWindow).monaco?.editor.getEditors()[0];
      const dom = editor?.getDomNode();
      const visible = editor?.getScrolledVisiblePosition({
        lineNumber: 1,
        column: 30,
      });
      if (!dom || !visible) return null;
      const rect = dom.getBoundingClientRect();
      return {
        x: rect.left + visible.left + 2,
        y: rect.top + visible.top + visible.height / 2,
      };
    });
    expect(point).not.toBeNull();
    await page.keyboard.down("Control");
    await page.mouse.move(
      (point as { x: number }).x,
      (point as { y: number }).y,
    );
    await page.waitForFunction(
      () =>
        document.querySelector(".monaco-editor .detected-link-active") !== null,
      undefined,
      { timeout: 10_000 },
    );

    // Activating the link rides the definition seam: the app opens
    // src/target.ts and reveals the server-reported location.
    await page.mouse.click(
      (point as { x: number }).x,
      (point as { y: number }).y,
    );
    await page.keyboard.up("Control");
    await expect(page.locator('[aria-label="Close target.ts"]')).toBeVisible({
      timeout: 15_000,
    });
    await page.waitForFunction(
      () => {
        const target = (window as MonacoWindow).monaco?.editor
          .getEditors()
          .find((editor) =>
            editor.getModel()?.getValue().includes("export function target_fn"),
          );
        const position = target?.getPosition();
        return position?.lineNumber === 1 && position.column === 17;
      },
      undefined,
      { timeout: 15_000 },
    );
  });
});
