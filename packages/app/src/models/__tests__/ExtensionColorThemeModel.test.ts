import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";
import { describe, expect, test, vi } from "vitest";

import type { ExtensionColorTheme } from "../../extensionHost/colorThemes";
import {
  type ExtensionColorThemeLoader,
  ExtensionColorThemeModel,
  type ExtensionColorThemeSnapshot,
} from "../ExtensionColorThemeModel";

const scanOf = (marker: string): ExtensionScan =>
  ({ authority: marker, extensions: [] }) as unknown as ExtensionScan;

const themeOf = (id: string): ExtensionColorTheme => ({
  record: {
    id,
    name: id,
    description: null,
    variants: {
      light: {
        editorTheme: `ttyx-ext-${id}`,
        inheritsDefaults: false,
        tokens: {},
        terminal: {
          background: "#ffffff",
          foreground: "#000000",
          cursor: "#000000",
          cursorAccent: "#ffffff",
          selection: "#cccccc",
          ansi: [],
        },
      },
      dark: null,
    },
  },
  editorThemeName: `ttyx-ext-${id}`,
  editorTheme: { base: "vs", inherit: true, rules: [], colors: {} },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("ExtensionColorThemeModel", () => {
  test("starts idle and clears back to idle for a null scan", async () => {
    const loader = vi.fn<ExtensionColorThemeLoader>();
    const model = new ExtensionColorThemeModel(loader);

    expect(model.getSnapshot()).toEqual({ status: "idle", themes: [] });
    await model.sync(null);
    expect(loader).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toEqual({ status: "idle", themes: [] });
  });

  test("publishes loading and then the loader's themes", async () => {
    const pending = deferred<ExtensionColorTheme[]>();
    const loader = vi.fn<ExtensionColorThemeLoader>(() => pending.promise);
    const model = new ExtensionColorThemeModel(loader);
    const seen: ExtensionColorThemeSnapshot[] = [];
    model.subscribe(() => seen.push(model.getSnapshot()));

    const roots: ExtensionRoots = {
      extensionsRoot: "/ext",
      builtinRoot: "/builtin",
    };
    const scan = scanOf("one");
    const running = model.sync(scan, roots);

    expect(loader).toHaveBeenCalledTimes(1);
    expect(loader).toHaveBeenCalledWith(scan, roots, {
      signal: expect.any(AbortSignal),
    });
    expect(model.getSnapshot().status).toBe("loading");

    pending.resolve([themeOf("github-light-default")]);
    await running;
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      themes: [themeOf("github-light-default")],
    });
    expect(seen.map((snapshot) => snapshot.status)).toEqual([
      "loading",
      "ready",
    ]);
  });

  test("is a no-op for the same scan and roots, and reloads when roots arrive", async () => {
    const loader = vi.fn<ExtensionColorThemeLoader>(async () => [
      themeOf("github-light-default"),
    ]);
    const model = new ExtensionColorThemeModel(loader);
    const scan = scanOf("one");

    const first = model.sync(scan, {});
    const second = model.sync(scan, {});
    expect(await second).toBe(await first);
    expect(loader).toHaveBeenCalledTimes(1);

    await model.sync(scan, { extensionsRoot: "/ext" });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test("aborts the previous load and ignores its stale result", async () => {
    const first = deferred<ExtensionColorTheme[]>();
    const second = deferred<ExtensionColorTheme[]>();
    const signals: AbortSignal[] = [];
    const loader = vi.fn<ExtensionColorThemeLoader>(
      (_scan, _roots, options) => {
        signals.push(options.signal as AbortSignal);
        return signals.length === 1 ? first.promise : second.promise;
      },
    );
    const model = new ExtensionColorThemeModel(loader);

    const firstRun = model.sync(scanOf("one"), {});
    const secondRun = model.sync(scanOf("two"), {});

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    second.resolve([themeOf("github-dark-default")]);
    await secondRun;
    first.resolve([themeOf("github-light-default")]);
    await firstRun;

    expect(model.getSnapshot()).toEqual({
      status: "ready",
      themes: [themeOf("github-dark-default")],
    });
  });

  test("degrades to no themes when the loader rejects", async () => {
    const loader = vi.fn<ExtensionColorThemeLoader>(async () => {
      throw new Error("boom");
    });
    const model = new ExtensionColorThemeModel(loader);

    await model.sync(scanOf("one"), {});
    expect(model.getSnapshot()).toEqual({ status: "ready", themes: [] });
  });

  test("sync(null) aborts an in-flight load without publishing the stale result", async () => {
    const pending = deferred<ExtensionColorTheme[]>();
    let signal: AbortSignal | undefined;
    const loader = vi.fn<ExtensionColorThemeLoader>(
      (_scan, _roots, options) => {
        signal = options.signal;
        return pending.promise;
      },
    );
    const model = new ExtensionColorThemeModel(loader);

    const running = model.sync(scanOf("one"), {});
    await model.sync(null);
    expect(signal?.aborted).toBe(true);
    expect(model.getSnapshot()).toEqual({ status: "idle", themes: [] });

    pending.resolve([themeOf("github-light-default")]);
    await running;
    expect(model.getSnapshot()).toEqual({ status: "idle", themes: [] });
  });

  test("installs and clears themes synchronously for tests", async () => {
    const loader = vi.fn<ExtensionColorThemeLoader>();
    const model = new ExtensionColorThemeModel(loader);

    model.__installForTests([themeOf("github-light-default")]);
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      themes: [themeOf("github-light-default")],
    });

    model.__installForTests(null);
    expect(model.getSnapshot()).toEqual({ status: "idle", themes: [] });
  });
});
