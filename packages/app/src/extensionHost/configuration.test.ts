import type { UriComponents } from "@ttyx/extension-host";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  createExtensionConfiguration,
  EXTENSION_CONFIGURATION_STORAGE_KEY,
} from "./configuration";

const root: UriComponents = {
  $mid: 1,
  scheme: "file",
  authority: "",
  path: "/workspace",
  query: "",
  fragment: "",
};
const otherRoot: UriComponents = {
  $mid: 1,
  scheme: "file",
  authority: "",
  path: "/elsewhere",
  query: "",
  fragment: "",
};

function stored(): unknown {
  const raw = window.localStorage.getItem(EXTENSION_CONFIGURATION_STORAGE_KEY);
  return raw === null ? null : JSON.parse(raw);
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  window.localStorage.clear();
});

describe("extension configuration", () => {
  it("returns a value an extension wrote to a later session's read", () => {
    const first = createExtensionConfiguration({ root });
    first.store.update({
      target: 2 /* USER */,
      key: "vim.useSystemClipboard",
      value: true,
    });
    first.dispose();

    const second = createExtensionConfiguration({ root });

    expect(second.store.snapshot().userLocal).toEqual({
      "vim.useSystemClipboard": true,
    });
  });

  it("keeps the defaults the installed extensions contribute", () => {
    const configuration = createExtensionConfiguration({
      root,
      defaults: { "vim.useSystemClipboard": false },
    });
    configuration.store.update({
      target: 2,
      key: "vim.useSystemClipboard",
      value: true,
    });

    expect(configuration.store.snapshot().defaults).toEqual({
      "vim.useSystemClipboard": false,
    });
    // The contributed defaults are not this device's state.
    expect(stored()).not.toHaveProperty("data.defaults");
  });

  it("keeps each workspace's own layer apart", () => {
    const here = createExtensionConfiguration({ root });
    here.store.update({
      target: 5 /* WORKSPACE */,
      key: "editor.tabSize",
      value: 4,
    });
    here.dispose();

    const elsewhere = createExtensionConfiguration({ root: otherRoot });
    expect(elsewhere.store.snapshot().workspace).toEqual({});
    elsewhere.dispose();

    const back = createExtensionConfiguration({ root });
    expect(back.store.snapshot().workspace).toEqual({ "editor.tabSize": 4 });
  });

  it("persists a workspace folder's layer under its own URI", () => {
    const first = createExtensionConfiguration({ root });
    first.store.update({
      target: 6 /* WORKSPACE_FOLDER */,
      key: "editor.tabSize",
      value: 8,
      resource: root,
    });
    first.dispose();

    const second = createExtensionConfiguration({ root });

    expect(second.store.snapshot().folders).toEqual([
      { uri: root, values: { "editor.tabSize": 8 } },
    ]);
  });

  it("persists a removal", () => {
    const first = createExtensionConfiguration({ root });
    first.store.update({ target: 2, key: "editor.fontSize", value: 14 });
    first.store.remove({ target: 2, key: "editor.fontSize" });
    first.dispose();

    const second = createExtensionConfiguration({ root });

    expect(second.store.snapshot().userLocal).toEqual({});
  });

  it("falls back to empty layers when the stored payload is corrupt", () => {
    window.localStorage.setItem(
      EXTENSION_CONFIGURATION_STORAGE_KEY,
      JSON.stringify({ v: 1, data: { userLocal: "not a layer" } }),
    );

    const configuration = createExtensionConfiguration({ root });

    expect(configuration.store.snapshot().userLocal).toEqual({});
  });

  it("stops persisting once it is disposed", () => {
    const configuration = createExtensionConfiguration({ root });
    configuration.dispose();

    configuration.store.update({
      target: 2,
      key: "vim.useSystemClipboard",
      value: true,
    });

    expect(stored()).toBeNull();
  });

  it("keeps a key named __proto__ a key", () => {
    const first = createExtensionConfiguration({ root });
    first.store.update({ target: 2, key: "__proto__", value: "written" });
    first.dispose();

    const second = createExtensionConfiguration({ root });

    expect(
      Object.hasOwn(second.store.snapshot().userLocal ?? {}, "__proto__"),
    ).toBe(true);
    expect(Object.getPrototypeOf({})).toBe(Object.prototype);
  });
});
