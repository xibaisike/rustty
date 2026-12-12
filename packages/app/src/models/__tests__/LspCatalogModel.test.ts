import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  __resetLspEnablementForTests,
  setLspEnabled,
} from "../../settings/lspEnablement";
import type { LspServer } from "../../utils/lspApi";
import { LspCatalogModel } from "../LspCatalogModel";

function server(overrides: Partial<LspServer> = {}): LspServer {
  return {
    id: "typescript",
    name: "TypeScript",
    languages: { ts: "typescript", tsx: "typescriptreact" },
    initializationOptions: null,
    install: null,
    detected: "/usr/local/bin/typescript-language-server",
    ...overrides,
  };
}

const rust = server({
  id: "rust-analyzer",
  name: "Rust",
  languages: { rs: "rust" },
  initializationOptions: { cargo: { buildScripts: { enable: true } } },
  detected: "/usr/local/bin/rust-analyzer",
});

/** The reserved entry `GET /api/lsp/servers` prepends (task 5.2). */
const vscode = server({
  id: "vscode",
  name: "VS Code extensions",
  languages: { rs: "rust" },
  detected: "/home/user/.ttyx/extensions/ttyx.ttyx-language-facade-1.0.0",
});

describe("LspCatalogModel", () => {
  beforeEach(() => {
    __resetLspEnablementForTests();
  });

  test("starts idle and stays referentially stable until a load", () => {
    const model = new LspCatalogModel(() => Promise.resolve([]));

    const before = model.getSnapshot();
    expect(before).toMatchObject({
      status: "idle",
      servers: [],
      error: null,
    });
    expect(model.getSnapshot()).toBe(before);
    // Nothing is claimed before the catalog lands.
    expect(model.lookup("src/main.ts")).toBeNull();
  });

  test("a successful load publishes ready and resolves paths through the inversion", async () => {
    const model = new LspCatalogModel(() => Promise.resolve([rust, server()]));
    const listener = vi.fn();
    model.subscribe(listener);

    await model.load();

    const snapshot = model.getSnapshot();
    expect(snapshot.status).toBe("ready");
    expect(snapshot.servers.map((entry) => entry.id)).toEqual([
      "rust-analyzer",
      "typescript",
    ]);
    expect(snapshot.error).toBeNull();
    // loading and ready are two distinct publications.
    expect(listener).toHaveBeenCalledTimes(2);

    expect(model.lookup("src/deep/main.rs")).toEqual({
      presetId: "rust-analyzer",
      lspLanguageId: "rust",
      server: rust,
    });
    // Every extension of a multi-extension preset is its own key.
    expect(model.lookup("app.ts")?.lspLanguageId).toBe("typescript");
    expect(model.lookup("app.tsx")?.lspLanguageId).toBe("typescriptreact");
    // Extension matching is case-insensitive and ignores the directory.
    expect(model.lookup("SRC/APP.TSX")?.presetId).toBe("typescript");
    // No dot-suffix match, a bare dot, and a dotfile are unclaimed.
    expect(model.lookup("Makefile")).toBeNull();
    expect(model.lookup("src/file.")).toBeNull();
    expect(model.lookup(".gitignore")).toBeNull();
  });

  test("multi-part extensions win over their shorter suffix", async () => {
    const model = new LspCatalogModel(() =>
      Promise.resolve([
        server({
          id: "angular",
          name: "Angular",
          languages: { ts: "typescript", "spec.ts": "typescript" },
        }),
      ]),
    );
    await model.load();

    expect(model.lookup("src/app.spec.ts")?.presetId).toBe("angular");
    // The returned entry is the multi-part one, so a longer title suffix is
    // distinguishable in a future preset; both map to the same languageId.
    expect(model.lookup("src/app.ts")?.lspLanguageId).toBe("typescript");
  });

  test("the reserved vscode entry wins a tie with a registry preset", async () => {
    // The server lists the reserved entry first (task 5.2), so it takes the
    // file types it claims even though a registry preset claims them too.
    const model = new LspCatalogModel(() => Promise.resolve([vscode, rust]));
    await model.load();

    expect(model.lookup("src/main.rs")).toEqual({
      presetId: "vscode",
      lspLanguageId: "rust",
      server: vscode,
    });
  });

  test("a disabled vscode entry falls back to the registry preset", async () => {
    const model = new LspCatalogModel(() => Promise.resolve([vscode, rust]));
    await model.load();
    setLspEnabled("vscode", false);

    expect(model.lookup("src/main.rs")?.presetId).toBe("rust-analyzer");

    setLspEnabled("vscode", true);
    expect(model.lookup("src/main.rs")?.presetId).toBe("vscode");
  });

  test("an undetected vscode entry falls back to the registry preset", async () => {
    const undetected = { ...vscode, detected: null };
    const model = new LspCatalogModel(() =>
      Promise.resolve([undetected, rust]),
    );
    await model.load();

    expect(model.lookup("src/main.rs")?.presetId).toBe("rust-analyzer");
  });

  test("an ineligible claim hands the file to the next claimant", async () => {
    const model = new LspCatalogModel(() =>
      Promise.resolve([
        server({
          id: "specs",
          name: "Specs",
          languages: { "spec.ts": "typescript" },
          detected: null,
        }),
        server({ id: "typescript", languages: { ts: "typescript" } }),
      ]),
    );
    await model.load();

    // The longest suffix is claimed by an entry that cannot serve the file, so
    // the shorter suffix's eligible claimant answers instead.
    expect(model.lookup("src/app.spec.ts")?.presetId).toBe("typescript");
    // A file whose only claimant is ineligible stays unclaimed.
    const lone = new LspCatalogModel(() =>
      Promise.resolve([server({ id: "disabled", languages: { rs: "rust" } })]),
    );
    await lone.load();
    setLspEnabled("disabled", false);
    expect(lone.lookup("src/main.rs")).toBeNull();
  });

  test("a registry-only catalog resolves as it did before", async () => {
    const first = server({
      id: "first",
      name: "First",
      languages: { ts: "a" },
    });
    const second = server({
      id: "second",
      name: "Second",
      languages: { ts: "b" },
    });
    const model = new LspCatalogModel(() => Promise.resolve([first, second]));
    await model.load();

    // No reserved entry in the catalog: the first claimant still wins, and an
    // entry the user never touched is enabled by default.
    expect(model.lookup("a.ts")).toEqual({
      presetId: "first",
      lspLanguageId: "a",
      server: first,
    });
  });

  test("a duplicate extension across presets resolves to the first", async () => {
    const first = server({
      id: "first",
      name: "First",
      languages: { ts: "a" },
    });
    const second = server({
      id: "second",
      name: "Second",
      languages: { ts: "b" },
    });
    const model = new LspCatalogModel(() => Promise.resolve([first, second]));
    await model.load();

    expect(model.lookup("a.ts")?.presetId).toBe("first");
  });

  test("an unextended nested name does not match a directory's suffix", async () => {
    const model = new LspCatalogModel(() =>
      Promise.resolve([server({ languages: { dots: "dots" } })]),
    );
    await model.load();

    expect(model.lookup("dir.dots/README")).toBeNull();
  });

  test("a failed load degrades to unavailable without throwing", async () => {
    const model = new LspCatalogModel(() =>
      Promise.reject(new Error("catalog boom")),
    );

    await expect(model.load()).resolves.toBeUndefined();

    const snapshot = model.getSnapshot();
    expect(snapshot.status).toBe("unavailable");
    expect(snapshot.servers).toEqual([]);
    expect(snapshot.error?.message).toBe("catalog boom");
    expect(model.lookup("main.rs")).toBeNull();
  });

  test("refresh always refetches and replaces the served state", async () => {
    let impl: () => Promise<LspServer[]> = () =>
      Promise.resolve([server({ detected: "/old/path" })]);
    let calls = 0;
    const model = new LspCatalogModel(() => {
      calls += 1;
      return impl();
    });

    await model.load();
    expect(calls).toBe(1);
    expect(model.getSnapshot().servers[0].detected).toBe("/old/path");

    impl = () => Promise.resolve([server({ detected: null })]);
    await model.refresh();

    expect(calls).toBe(2);
    expect(model.getSnapshot().servers[0].detected).toBeNull();
  });

  test("load fetches once per session and shares an in-flight load", async () => {
    let calls = 0;
    const pending: { resolve: ((servers: LspServer[]) => void) | null } = {
      resolve: null,
    };
    const model = new LspCatalogModel(
      () =>
        new Promise<LspServer[]>((resolve) => {
          calls += 1;
          pending.resolve = resolve;
        }),
    );

    const first = model.load();
    const second = model.load();
    const refreshed = model.refresh();
    pending.resolve?.([rust]);
    await Promise.all([first, second, refreshed]);
    expect(calls).toBe(1);
    expect(model.getSnapshot().status).toBe("ready");

    // Once ready, load() is a no-op: the catalog is fetched once per session.
    await model.load();
    expect(calls).toBe(1);
    // ...while an explicit refresh still refetches.
    const again = model.refresh();
    expect(calls).toBe(2);
    pending.resolve?.([rust]);
    await again;
  });

  test("a refetch keeps the last servers while it is in flight", async () => {
    const model = new LspCatalogModel(() => Promise.resolve([rust, server()]));
    await model.load();

    const refresh = model.refresh();
    expect(model.getSnapshot().status).toBe("loading");
    // The previous catalog still answers the attach path during the refetch.
    expect(model.lookup("main.rs")?.presetId).toBe("rust-analyzer");

    await refresh;
    expect(model.getSnapshot().status).toBe("ready");
  });

  test("the test seam installs and resets state", () => {
    const model = new LspCatalogModel(() => Promise.resolve([]));

    model.__installForTests([rust]);
    expect(model.getSnapshot().status).toBe("ready");
    expect(model.lookup("main.rs")?.presetId).toBe("rust-analyzer");

    model.__installForTests(null);
    expect(model.getSnapshot()).toMatchObject({
      status: "idle",
      servers: [],
      error: null,
    });
    expect(model.lookup("main.rs")).toBeNull();
  });
});
