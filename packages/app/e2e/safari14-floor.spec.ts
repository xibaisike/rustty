import { expect, test } from "@playwright/test";
import { createSession, waitForTerminalConnected } from "./helpers";

// Safari 14.1 is the dist floor (vite.config.ts `build.target`). esbuild only
// lowers syntax, so the runtime APIs below are restored by src/polyfills.ts
// before any app module evaluates. Removing them in a current engine
// reproduces that floor, which exercises the polyfill path itself rather than
// just the build config.
test.describe("Safari 14 runtime floor", () => {
  test.describe.configure({ timeout: 15_000 });

  test.beforeEach(async ({ context }) => {
    await context.addInitScript(() => {
      const g = globalThis as unknown as Record<string, unknown>;
      delete g.structuredClone;
      delete g.requestIdleCallback;
      delete g.cancelIdleCallback;
      delete (Object as unknown as Record<string, unknown>).hasOwn;
      delete (Array.prototype as unknown as Record<string, unknown>).at;
      delete (String.prototype as unknown as Record<string, unknown>).at;
    });
  });

  test("boots and connects with the missing APIs polyfilled", async ({
    page,
  }) => {
    await page.goto("/?mode=session&rendererType=dom");

    const restored = await page.evaluate(() => ({
      structuredClone: typeof globalThis.structuredClone,
      hasOwn: typeof Object.hasOwn,
      arrayAt: typeof [].at,
      stringAt: typeof "".at,
      requestIdleCallback: typeof globalThis.requestIdleCallback,
      cancelIdleCallback: typeof globalThis.cancelIdleCallback,
    }));
    expect(restored).toEqual({
      structuredClone: "function",
      hasOwn: "function",
      arrayAt: "function",
      stringAt: "function",
      requestIdleCallback: "function",
      cancelIdleCallback: "function",
    });

    await createSession(page, "safari14-floor");
    await waitForTerminalConnected(page);

    // The flattened Tailwind sheet paints the shell; if `@layer` were left in
    // place a Safari 14 engine would drop it and the page would stay unpainted.
    const background = await page.evaluate(
      () => getComputedStyle(document.body).backgroundColor,
    );
    expect(background).not.toBe("rgba(0, 0, 0, 0)");
  });
});
