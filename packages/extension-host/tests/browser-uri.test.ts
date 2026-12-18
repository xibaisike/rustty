import { describe, expect, it } from "vitest";
import {
  asBrowserUri,
  asBrowserUriHandler,
} from "../src/services/browser-uri.js";

const options = { basePath: "", origin: "https://ttyx.example:7681" };

const remote = (path: string, rest: Record<string, unknown> = {}) => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
  ...rest,
});

describe("$asBrowserUri", () => {
  it("rewrites a host-minted URI to the resource route's URL", () => {
    expect(
      asBrowserUri(remote("/vscodevim.vim-1.27.2/out/extension.js"), options),
    ).toEqual({
      $mid: 1,
      scheme: "https",
      authority: "ttyx.example:7681",
      path: "/api/vscode/ext/vscodevim.vim-1.27.2/out/extension.js",
      query: "",
      fragment: "",
    });
  });

  it("addresses the file relative to the extension root under a base path", () => {
    expect(
      asBrowserUri(remote("/vscodevim.vim-1.27.2/dist/browser.js"), {
        ...options,
        basePath: "/mounted/",
      }).path,
    ).toBe("/mounted/api/vscode/ext/vscodevim.vim-1.27.2/dist/browser.js");
  });

  it("keeps the query and the fragment", () => {
    expect(
      asBrowserUri(
        remote("/vscodevim.vim-1.27.2/out/extension.js", {
          query: "v=1",
          fragment: "top",
        }),
        options,
      ),
    ).toMatchObject({ query: "v=1", fragment: "top" });
  });

  it("rejects a file URI", () => {
    expect(() =>
      asBrowserUri(
        { $mid: 1, scheme: "file", path: "/home/user/secret.txt" },
        options,
      ),
    ).toThrow(/only vscode-remote: URIs, not file:/);
  });

  it("rejects a URI that names no extension root", () => {
    expect(() => asBrowserUri(remote("/"), options)).toThrow(
      /without an extension root/,
    );
    expect(() => asBrowserUri({}, options)).toThrow(/without a URI/);
  });

  it("answers the call's first argument", () => {
    const handler = asBrowserUriHandler(options);
    expect(
      handler("$asBrowserUri", [remote("/a.b-1.0.0/main.js")]),
    ).toMatchObject({ path: "/api/vscode/ext/a.b-1.0.0/main.js" });
  });

  it("addresses an absolute extension path relative to the extensions root", () => {
    expect(
      asBrowserUri(remote("/srv/extensions/a.b-1.0.0/dist/browser.js"), {
        ...options,
        extensionsRoot: "/srv/extensions",
      }).path,
    ).toBe("/api/vscode/ext/$GLOBAL/a.b-1.0.0/dist/browser.js");
  });

  it("accepts a root with a trailing slash and a base path", () => {
    expect(
      asBrowserUri(remote("/srv/extensions/a.b-1.0.0/media/icon.png"), {
        ...options,
        basePath: "/mounted",
        extensionsRoot: "/srv/extensions/",
      }).path,
    ).toBe("/mounted/api/vscode/ext/$GLOBAL/a.b-1.0.0/media/icon.png");
  });

  it("addresses a built-in extension path under the built-in root", () => {
    expect(
      asBrowserUri(remote("/srv/package/extensions/git/dist/browser.js"), {
        ...options,
        extensionsRoot: "/srv/extensions",
        builtinRoot: "/srv/package/extensions",
      }).path,
    ).toBe("/api/vscode/ext/$BUILTIN/git/dist/browser.js");
  });

  it("tells the built-in root apart from the installed one", () => {
    expect(
      asBrowserUri(remote("/srv/package/extensions/git/package.json"), {
        ...options,
        extensionsRoot: "/srv/extensions",
        builtinRoot: "/srv/package/extensions/",
      }).path,
    ).toBe("/api/vscode/ext/$BUILTIN/git/package.json");
  });

  it("leaves a path the root does not prefix as it was", () => {
    expect(
      asBrowserUri(remote("/elsewhere/a.b-1.0.0/main.js"), {
        ...options,
        extensionsRoot: "/srv/extensions",
      }).path,
    ).toBe("/api/vscode/ext/elsewhere/a.b-1.0.0/main.js");
    expect(
      asBrowserUri(remote("/a.b-1.0.0/main.js"), {
        ...options,
        extensionsRoot: "/srv/extensions",
      }).path,
    ).toBe("/api/vscode/ext/a.b-1.0.0/main.js");
  });

  it("addresses a path that names its root by that root", () => {
    expect(
      asBrowserUri(remote("$GLOBAL/a.b-1.0.0/dist/browser.js"), {
        ...options,
        extensionsRoot: "/srv/extensions",
      }).path,
    ).toBe("/api/vscode/ext/$GLOBAL/a.b-1.0.0/dist/browser.js");
    expect(
      asBrowserUri(remote("$BUILTIN/git/dist/browser.js"), {
        ...options,
        extensionsRoot: "/srv/extensions",
        builtinRoot: "/srv/package/extensions",
      }).path,
    ).toBe("/api/vscode/ext/$BUILTIN/git/dist/browser.js");
  });
});
