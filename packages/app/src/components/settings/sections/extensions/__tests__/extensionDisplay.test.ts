import { describe, expect, it } from "vitest";
import { extensionDisplay } from "../extensionDisplay";

const description = (path: string, icon = "media/icon.png"): unknown => ({
  identifier: { value: "acme.ui" },
  name: "ui",
  publisher: "acme",
  version: "1.0.0",
  icon,
  extensionLocation: {
    $mid: 1,
    scheme: "vscode-remote",
    authority: "ttyx",
    path,
  },
});

describe("the extension display", () => {
  it("addresses an extension the scan named under its root", () => {
    expect(
      extensionDisplay(description("$GLOBAL/acme.ui-1.0.0"), {
        extensionsRoot: "/srv/extensions",
      }).iconUrl,
    ).toBe("/api/vscode/ext/$GLOBAL/acme.ui-1.0.0/media/icon.png");
  });

  it("addresses an installed extension under the extensions root", () => {
    expect(
      extensionDisplay(description("/srv/extensions/acme.ui-1.0.0"), {
        extensionsRoot: "/srv/extensions",
      }).iconUrl,
    ).toBe("/api/vscode/ext/$GLOBAL/acme.ui-1.0.0/media/icon.png");
  });

  it("addresses a built-in extension under the built-in root", () => {
    expect(
      extensionDisplay(description("/srv/package/extensions/git"), {
        extensionsRoot: "/srv/extensions",
        builtinRoot: "/srv/package/extensions",
      }).iconUrl,
    ).toBe("/api/vscode/ext/$BUILTIN/git/media/icon.png");
  });

  it("keeps the directory of a path no root holds", () => {
    expect(
      extensionDisplay(description("/elsewhere/acme.ui-1.0.0"), {
        extensionsRoot: "/srv/extensions",
      }).iconUrl,
    ).toBe("/api/vscode/ext/acme.ui-1.0.0/media/icon.png");
  });

  it("reports no icon for a manifest that declares none", () => {
    expect(
      extensionDisplay(description("/srv/extensions/acme.ui-1.0.0", ""), {
        extensionsRoot: "/srv/extensions",
      }).iconUrl,
    ).toBeNull();
  });

  it("links an extension to its Open VSX detail page", () => {
    expect(
      extensionDisplay(description("/srv/extensions/acme.ui-1.0.0")).detailUrl,
    ).toBe("https://open-vsx.org/extension/acme/ui");
  });

  it("reports no detail page for an identifier without a publisher", () => {
    expect(
      extensionDisplay({
        identifier: { value: "ui" },
        name: "ui",
        version: "1.0.0",
      }).detailUrl,
    ).toBeNull();
  });
});
