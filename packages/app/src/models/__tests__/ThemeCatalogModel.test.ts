import { describe, expect, test, vi } from "vitest";

import type { ThemeCatalogPayload } from "../../utils/themeApi";
import { ThemeCatalogModel } from "../ThemeCatalogModel";

const ANSI_16 = Array.from({ length: 16 }, () => "#000000");

const fixture = (): ThemeCatalogPayload => ({
  themes: {
    version: 1,
    defaultThemeId: "terax-default",
    themes: [
      {
        id: "terax-default",
        name: "Terax Default",
        description: null,
        variants: {
          light: {
            editorTheme: null,
            inheritsDefaults: true,
            tokens: null,
            terminal: {
              background: "#f8f9fa",
              foreground: "#20252b",
              cursor: "#286c00",
              cursorAccent: "#f8f9fa",
              selection: "#d3d3d3",
              ansi: [...ANSI_16],
            },
          },
          dark: null,
        },
      },
    ],
  },
  iconThemes: {
    version: 1,
    defaultIconThemeId: "webstorm",
    iconThemes: [
      {
        id: "webstorm",
        name: "Webstorm",
        glyphs: { file: { asset: "file.svg" } },
        defaults: {
          file: "file",
          folder: null,
          folderExpanded: null,
          rootFolder: null,
          rootFolderExpanded: null,
        },
        fileNames: {},
        fileExtensions: {},
        folderNames: {},
        folderNamesExpanded: {},
      },
    ],
  },
});

describe("ThemeCatalogModel", () => {
  test("starts idle and stays referentially stable until a load", () => {
    const model = new ThemeCatalogModel(() => Promise.resolve(fixture()));

    const before = model.getSnapshot();
    expect(before).toMatchObject({
      status: "idle",
      themes: null,
      iconThemes: null,
      error: null,
    });
    expect(model.getSnapshot()).toBe(before);
  });

  test("a successful load publishes ready with both catalogs", async () => {
    const model = new ThemeCatalogModel(() => Promise.resolve(fixture()));
    const listener = vi.fn();
    model.subscribe(listener);

    await model.load();

    const snapshot = model.getSnapshot();
    expect(snapshot.status).toBe("ready");
    expect(snapshot.themes?.defaultThemeId).toBe("terax-default");
    expect(snapshot.iconThemes?.defaultIconThemeId).toBe("webstorm");
    expect(snapshot.error).toBeNull();
    // loading and ready are two distinct publications.
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("a failed load degrades to unavailable with the error", async () => {
    const model = new ThemeCatalogModel(() =>
      Promise.reject(new Error("catalog boom")),
    );

    await model.load();

    const snapshot = model.getSnapshot();
    expect(snapshot.status).toBe("unavailable");
    expect(snapshot.themes).toBeNull();
    expect(snapshot.iconThemes).toBeNull();
    expect(snapshot.error?.message).toBe("catalog boom");
  });

  test("retry after a failure reloads and can reach ready", async () => {
    let impl: () => Promise<ThemeCatalogPayload> = () =>
      Promise.reject(new Error("offline"));
    const model = new ThemeCatalogModel(() => impl());

    await model.load();
    expect(model.getSnapshot().status).toBe("unavailable");

    impl = () => Promise.resolve(fixture());
    await model.retry();

    expect(model.getSnapshot().status).toBe("ready");
    expect(model.getSnapshot().themes?.themes).toHaveLength(1);
  });

  test("load fetches once per session; retry shares an in-flight load", async () => {
    let calls = 0;
    let resolveInflight: ((payload: ThemeCatalogPayload) => void) | null = null;
    const model = new ThemeCatalogModel(
      () =>
        new Promise<ThemeCatalogPayload>((resolve) => {
          calls += 1;
          resolveInflight = resolve;
        }),
    );

    const first = model.load();
    const second = model.retry();
    resolveInflight!(fixture());
    await Promise.all([first, second]);
    expect(calls).toBe(1);
    expect(model.getSnapshot().status).toBe("ready");

    // Once ready, load() is a no-op: the catalog is fetched once per session.
    await model.load();
    expect(calls).toBe(1);
  });
});
