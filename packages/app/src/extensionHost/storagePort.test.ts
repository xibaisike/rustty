import type { UriComponents } from "@ttyx/extension-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createExtensionStoragePort,
  EXTENSION_STORAGE_STORAGE_KEY,
} from "./storagePort";

const root: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace",
  query: "",
  fragment: "",
};
const otherRoot: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/elsewhere",
  query: "",
  fragment: "",
};

function stored(): unknown {
  const raw = window.localStorage.getItem(EXTENSION_STORAGE_STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe("extension storage", () => {
  it("returns a value an extension wrote to a later session's read", () => {
    const first = createExtensionStoragePort({ root });
    first.set(true, "publisher.vim", { lastMode: "normal" });

    const second = createExtensionStoragePort({ root });

    expect(second.get(true, "publisher.vim")).toEqual({ lastMode: "normal" });
  });

  it("answers nothing for an extension that stored nothing", () => {
    const port = createExtensionStoragePort({ root });

    expect(port.get(true, "publisher.vim")).toBeUndefined();
    expect(port.get(false, "publisher.vim")).toBeUndefined();
  });

  it("keeps an extension's shared and workspace values apart", () => {
    const port = createExtensionStoragePort({ root });

    port.set(true, "publisher.vim", { scope: "shared" });
    port.set(false, "publisher.vim", { scope: "workspace" });

    expect(port.get(true, "publisher.vim")).toEqual({ scope: "shared" });
    expect(port.get(false, "publisher.vim")).toEqual({ scope: "workspace" });
  });

  it("keeps each workspace's own values apart", () => {
    const here = createExtensionStoragePort({ root });
    here.set(false, "publisher.vim", { workspace: "here" });

    const elsewhere = createExtensionStoragePort({ root: otherRoot });
    expect(elsewhere.get(false, "publisher.vim")).toBeUndefined();

    const back = createExtensionStoragePort({ root });
    expect(back.get(false, "publisher.vim")).toEqual({ workspace: "here" });
  });

  it("keeps each extension's values apart", () => {
    const port = createExtensionStoragePort({ root });

    port.set(true, "publisher.vim", { owner: "vim" });
    port.set(true, "publisher.other", { owner: "other" });

    expect(port.get(true, "publisher.other")).toEqual({ owner: "other" });
  });

  it("replaces a value an extension writes again", () => {
    const port = createExtensionStoragePort({ root });

    port.set(true, "publisher.vim", { count: 1 });
    port.set(true, "publisher.vim", { count: 2 });

    expect(port.get(true, "publisher.vim")).toEqual({ count: 2 });
  });

  it("falls back to empty values when the stored payload is corrupt", () => {
    window.localStorage.setItem(
      EXTENSION_STORAGE_STORAGE_KEY,
      JSON.stringify({ v: 1, data: { shared: "not a record" } }),
    );

    const port = createExtensionStoragePort({ root });

    expect(port.get(true, "publisher.vim")).toBeUndefined();
  });

  it("keeps a key named __proto__ a key", () => {
    const port = createExtensionStoragePort({ root });

    port.set(true, "__proto__", { written: true });

    expect(port.get(true, "__proto__")).toEqual({ written: true });
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });

  it("persists what it stores", () => {
    const port = createExtensionStoragePort({ root });

    port.set(false, "publisher.vim", { lastMode: "insert" });

    expect(stored()).toEqual({
      v: 1,
      data: {
        shared: {},
        workspaces: {
          "vscode-remote://ttyx/workspace": {
            "publisher.vim": { lastMode: "insert" },
          },
        },
      },
    });
  });
});
