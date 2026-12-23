import type { ExtensionRoots } from "@ttyx/extension-host";
import type { ExtensionScan } from "@ttyx/vscode/browser";
import { describe, expect, test, vi } from "vitest";

import type { ProductIconThemeRecord } from "../../utils/themeApi";
import {
  type ProductIconThemeLoader,
  ProductIconThemeModel,
  type ProductIconThemeSnapshot,
} from "../ProductIconThemeModel";

const scanOf = (marker: string): ExtensionScan =>
  ({ authority: marker, extensions: [] }) as unknown as ExtensionScan;

const themeOf = (id: string): ProductIconThemeRecord => ({
  id,
  name: id,
  fonts: [
    {
      family: `family-${id}`,
      sources: [{ url: `/${id}.woff`, format: "woff" }],
      weight: "normal",
      style: "normal",
    },
  ],
  glyphs: {
    files: {
      character: "\ue000",
      fontFamily: `family-${id}`,
      fontWeight: "normal",
      fontStyle: "normal",
    },
  },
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

describe("ProductIconThemeModel", () => {
  test("starts idle and clears back to idle for a null scan", async () => {
    const loader = vi.fn<ProductIconThemeLoader>();
    const model = new ProductIconThemeModel(loader);

    expect(model.getSnapshot()).toEqual({
      status: "idle",
      productIconThemes: [],
    });
    await model.sync(null);
    expect(loader).not.toHaveBeenCalled();
    expect(model.getSnapshot()).toEqual({
      status: "idle",
      productIconThemes: [],
    });
  });

  test("publishes loading and then the loader's themes", async () => {
    const pending = deferred<ProductIconThemeRecord[]>();
    const loader = vi.fn<ProductIconThemeLoader>(() => pending.promise);
    const model = new ProductIconThemeModel(loader);
    const seen: ProductIconThemeSnapshot[] = [];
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

    pending.resolve([themeOf("icons-carbon")]);
    await running;
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      productIconThemes: [themeOf("icons-carbon")],
    });
    expect(seen.map((snapshot) => snapshot.status)).toEqual([
      "loading",
      "ready",
    ]);
  });

  test("is a no-op for the same scan and roots, and reloads when roots arrive", async () => {
    const loader = vi.fn<ProductIconThemeLoader>(async () => [
      themeOf("icons-carbon"),
    ]);
    const model = new ProductIconThemeModel(loader);
    const scan = scanOf("one");

    const first = model.sync(scan, {});
    const second = model.sync(scan, {});
    expect(await second).toBe(await first);
    expect(loader).toHaveBeenCalledTimes(1);

    await model.sync(scan, { extensionsRoot: "/ext" });
    expect(loader).toHaveBeenCalledTimes(2);
  });

  test("aborts the previous load and ignores its stale result", async () => {
    const first = deferred<ProductIconThemeRecord[]>();
    const second = deferred<ProductIconThemeRecord[]>();
    const signals: AbortSignal[] = [];
    const loader = vi.fn<ProductIconThemeLoader>((_scan, _roots, options) => {
      signals.push(options.signal as AbortSignal);
      return signals.length === 1 ? first.promise : second.promise;
    });
    const model = new ProductIconThemeModel(loader);

    const firstRun = model.sync(scanOf("one"), {});
    const secondRun = model.sync(scanOf("two"), {});

    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);

    second.resolve([themeOf("second")]);
    await secondRun;
    first.resolve([themeOf("first")]);
    await firstRun;

    expect(model.getSnapshot()).toEqual({
      status: "ready",
      productIconThemes: [themeOf("second")],
    });
  });

  test("degrades to no themes when the loader rejects", async () => {
    const loader = vi.fn<ProductIconThemeLoader>(async () => {
      throw new Error("boom");
    });
    const model = new ProductIconThemeModel(loader);

    await model.sync(scanOf("one"), {});
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      productIconThemes: [],
    });
  });

  test("sync(null) aborts an in-flight load without publishing the stale result", async () => {
    const pending = deferred<ProductIconThemeRecord[]>();
    let signal: AbortSignal | undefined;
    const loader = vi.fn<ProductIconThemeLoader>((_scan, _roots, options) => {
      signal = options.signal;
      return pending.promise;
    });
    const model = new ProductIconThemeModel(loader);

    const running = model.sync(scanOf("one"), {});
    await model.sync(null);
    expect(signal?.aborted).toBe(true);
    expect(model.getSnapshot()).toEqual({
      status: "idle",
      productIconThemes: [],
    });

    pending.resolve([themeOf("icons-carbon")]);
    await running;
    expect(model.getSnapshot()).toEqual({
      status: "idle",
      productIconThemes: [],
    });
  });

  test("installs and clears themes synchronously for tests", async () => {
    const loader = vi.fn<ProductIconThemeLoader>();
    const model = new ProductIconThemeModel(loader);

    model.__installForTests([themeOf("icons-carbon")]);
    expect(model.getSnapshot()).toEqual({
      status: "ready",
      productIconThemes: [themeOf("icons-carbon")],
    });

    model.__installForTests(null);
    expect(model.getSnapshot()).toEqual({
      status: "idle",
      productIconThemes: [],
    });
  });
});
