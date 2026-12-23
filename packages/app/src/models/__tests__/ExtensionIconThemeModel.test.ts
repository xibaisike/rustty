import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";
import { describe, expect, test, vi } from "vitest";

import type { IconThemeRecord } from "../../utils/themeApi";
import {
  type ExtensionIconThemeLoader,
  ExtensionIconThemeModel,
  type ExtensionIconThemeSnapshot,
} from "../ExtensionIconThemeModel";

const scanOf = (marker: string): ExtensionScan =>
  ({ authority: marker, extensions: [] }) as unknown as ExtensionScan;

const themeOf = (id: string): IconThemeRecord => ({
  id,
  name: id,
  glyphs: {},
  defaults: {
    file: null,
    folder: null,
    folderExpanded: null,
    rootFolder: null,
    rootFolderExpanded: null,
  },
  fileNames: {},
  fileExtensions: {},
  folderNames: {},
  folderNamesExpanded: {},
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

describe("ExtensionIconThemeModel", () => {
  test("starts idle and clears back to idle for a null scan", async () => {
    const loader = vi.fn<ExtensionIconThemeLoader>();
    const model = new ExtensionIconThemeModel(loader);

    expect(model.getSnapshot()).toEqual({ status: "idle", iconThemes: [] });
    await model.sync(null);
    expect(loader).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toEqual({ status: "idle", iconThemes: [] });
  });

  test("publishes loading and then the loader's themes", async () => {
    const pending = deferred<IconThemeRecord[]>();
    const loader = vi.fn<ExtensionIconThemeLoader>(() => pending.promise);
    const model = new ExtensionIconThemeModel(loader);
    const seen: ExtensionIconThemeSnapshot[] = [];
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

    pending.resolve([themeOf("catppuccin-mocha")]);
    await running;
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      iconThemes: [themeOf("catppuccin-mocha")],
    });
    expect(seen.map((snapshot) => snapshot.status)).toEqual([
      "loading",
      "ready",
    ]);
  });

  test("is a no-op for the same scan and roots, and reloads when roots arrive", async () => {
    const loader = vi.fn<ExtensionIconThemeLoader>(async () => [
      themeOf("catppuccin-mocha"),
    ]);
    const model = new ExtensionIconThemeModel(loader);
    const scan = scanOf("one");

    const first = model.sync(scan, {});
    const second = model.sync(scan, {});
    expect(await second).toBe(await first);
    expect(loader).toHaveBeenCalledTimes(1);

    await model.sync(scan, { extensionsRoot: "/ext" });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test("aborts the previous load and ignores its stale result", async () => {
    const first = deferred<IconThemeRecord[]>();
    const second = deferred<IconThemeRecord[]>();
    const signals: AbortSignal[] = [];
    const loader = vi.fn<ExtensionIconThemeLoader>((_scan, _roots, options) => {
      signals.push(options.signal as AbortSignal);
      return signals.length === 1 ? first.promise : second.promise;
    });
    const model = new ExtensionIconThemeModel(loader);

    const firstRun = model.sync(scanOf("one"), {});
    const secondRun = model.sync(scanOf("two"), {});

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    second.resolve([themeOf("catppuccin-latte")]);
    await secondRun;
    first.resolve([themeOf("catppuccin-mocha")]);
    await firstRun;

    expect(model.getSnapshot()).toEqual({
      status: "ready",
      iconThemes: [themeOf("catppuccin-latte")],
    });
  });

  test("degrades to no themes when the loader rejects", async () => {
    const loader = vi.fn<ExtensionIconThemeLoader>(async () => {
      throw new Error("boom");
    });
    const model = new ExtensionIconThemeModel(loader);

    await model.sync(scanOf("one"), {});
    expect(model.getSnapshot()).toEqual({ status: "ready", iconThemes: [] });
  });

  test("sync(null) aborts an in-flight load without publishing the stale result", async () => {
    const pending = deferred<IconThemeRecord[]>();
    let signal: AbortSignal | undefined;
    const loader = vi.fn<ExtensionIconThemeLoader>((_scan, _roots, options) => {
      signal = options.signal;
      return pending.promise;
    });
    const model = new ExtensionIconThemeModel(loader);

    const running = model.sync(scanOf("one"), {});
    await model.sync(null);
    expect(signal?.aborted).toBe(true);
    expect(model.getSnapshot()).toEqual({ status: "idle", iconThemes: [] });

    pending.resolve([themeOf("catppuccin-mocha")]);
    await running;
    expect(model.getSnapshot()).toEqual({ status: "idle", iconThemes: [] });
  });

  test("installs and clears themes synchronously for tests", async () => {
    const loader = vi.fn<ExtensionIconThemeLoader>();
    const model = new ExtensionIconThemeModel(loader);

    model.__installForTests([themeOf("catppuccin-mocha")]);
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      iconThemes: [themeOf("catppuccin-mocha")],
    });

    model.__installForTests(null);
    expect(model.getSnapshot()).toEqual({ status: "idle", iconThemes: [] });
  });
});
