import { describe, expect, it } from "vitest";
import { resolveHostKind } from "../src/session/kind.js";

const extension = (fields: Record<string, unknown>) => ({
  identifier: { value: "publisher.name" },
  ...fields,
});

const both = extension({
  extensionKind: ["ui"],
  browser: "./dist/browser.js",
  main: "./out/extension.js",
});

describe("host kind resolution", () => {
  it("hosts an extension with a browser entry point in the worker kind", () => {
    expect(
      resolveHostKind(
        extension({ extensionKind: ["ui"], browser: "./dist/browser.js" }),
      ),
    ).toEqual({ hosted: true, kind: "worker", entry: "./dist/browser.js" });
  });

  it("hosts an extension with a main entry point in the node kind", () => {
    expect(
      resolveHostKind(
        extension({ extensionKind: ["workspace"], main: "./out/extension.js" }),
      ),
    ).toEqual({ hosted: true, kind: "node", entry: "./out/extension.js" });
  });

  it("reports an extension with no usable entry point as not hosted", () => {
    expect(
      resolveHostKind(
        extension({ extensionKind: ["ui"], main: "./out/extension.js" }),
      ),
    ).toEqual({
      hosted: false,
      reason: "the extension has no entry point for a kind it declares",
    });
    expect(
      resolveHostKind(extension({ extensionKind: ["ui", "workspace"] })),
    ).toEqual({
      hosted: false,
      reason: "the extension has no entry point for a kind it declares",
    });
  });

  it("forces the other kind when the host overrides it", () => {
    expect(resolveHostKind(both)).toEqual({
      hosted: true,
      kind: "worker",
      entry: "./dist/browser.js",
    });
    expect(resolveHostKind(both, "node")).toEqual({
      hosted: true,
      kind: "node",
      entry: "./out/extension.js",
    });
  });

  it("does not host an extension overridden to a kind it has no entry point for", () => {
    expect(
      resolveHostKind(
        extension({ extensionKind: ["ui"], browser: "./dist/browser.js" }),
        "node",
      ),
    ).toEqual({
      hosted: false,
      reason: "the extension has no main entry point for the node kind",
    });
  });

  it("follows the order the extension prefers its kinds in", () => {
    const entries = {
      browser: "./dist/browser.js",
      main: "./out/extension.js",
    };

    expect(
      resolveHostKind(
        extension({ extensionKind: ["ui", "workspace"], ...entries }),
      ),
    ).toMatchObject({ kind: "worker" });
    expect(
      resolveHostKind(
        extension({ extensionKind: ["workspace", "ui"], ...entries }),
      ),
    ).toMatchObject({ kind: "node" });
    expect(
      resolveHostKind(
        extension({
          extensionKind: ["ui", "workspace"],
          main: "./out/extension.js",
        }),
      ),
    ).toMatchObject({ kind: "node" });
  });

  it("reads an undeclared kind as workspace, and an empty one as none", () => {
    expect(
      resolveHostKind(extension({ main: "./out/extension.js" })),
    ).toMatchObject({ kind: "node" });
    expect(
      resolveHostKind(extension({ browser: "./dist/browser.js" })),
    ).toMatchObject({ hosted: false });
    expect(
      resolveHostKind(
        extension({
          extensionKind: [],
          browser: "./dist/browser.js",
          main: "./out/extension.js",
        }),
      ),
    ).toEqual({
      hosted: false,
      reason: "the extension declares no extension kind",
    });
  });
});
