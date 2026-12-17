import { describe, expect, it } from "vitest";

import { hostedKinds, partitionExtensions } from "../partition.js";
import {
  nodeExtension,
  scanOf,
  unhostedExtension,
  workerExtension,
} from "./support.js";

const both = {
  identifier: { value: "acme.both", _lower: "acme.both" },
  extensionKind: ["ui", "workspace"],
  browser: "./dist/browser.js",
  main: "./out/extension.js",
};

describe("the kind partition", () => {
  it("hosts a worker-only set in the worker kind", () => {
    const partition = partitionExtensions(scanOf([workerExtension]));

    expect(partition.worker).toEqual([workerExtension]);
    expect(partition.node).toEqual([]);
    expect(partition.unhosted).toEqual([]);
    expect(hostedKinds(partition)).toEqual(["worker"]);
  });

  it("hosts a node-only set in the node kind", () => {
    const partition = partitionExtensions(scanOf([nodeExtension]));

    expect(partition.worker).toEqual([]);
    expect(partition.node).toEqual([nodeExtension]);
    expect(partition.unhosted).toEqual([]);
    expect(hostedKinds(partition)).toEqual(["node"]);
  });

  it("splits a set that spans both kinds", () => {
    const partition = partitionExtensions(
      scanOf([workerExtension, nodeExtension]),
    );

    expect(partition.worker).toEqual([workerExtension]);
    expect(partition.node).toEqual([nodeExtension]);
    expect(hostedKinds(partition)).toEqual(["worker", "node"]);
  });

  it("leaves an extension that resolves to no kind out of every host", () => {
    const partition = partitionExtensions(
      scanOf([unhostedExtension, workerExtension]),
    );

    expect(partition.unhosted).toEqual([
      {
        description: unhostedExtension,
        reason: "the extension has no entry point for a kind it declares",
      },
    ]);
    expect(partition.worker).toEqual([workerExtension]);
    expect(partition.node).toEqual([]);
  });

  it("starts nothing for a set no kind can host", () => {
    const partition = partitionExtensions(scanOf([unhostedExtension]));

    expect(hostedKinds(partition)).toEqual([]);
  });

  it("follows the sides an extension declares, with no override", () => {
    const uiWithoutBrowser = {
      identifier: { value: "acme.ui-only", _lower: "acme.ui-only" },
      extensionKind: ["ui"],
      main: "./out/extension.js",
    };
    const undeclared = {
      identifier: { value: "acme.undeclared", _lower: "acme.undeclared" },
      main: "./out/extension.js",
    };

    const partition = partitionExtensions(
      scanOf([uiWithoutBrowser, undeclared, both]),
    );

    // A side the extension ships no entry point for is never forced onto the
    // other kind; the next side it declares is tried instead.
    expect(partition.worker).toEqual([both]);
    expect(partition.node).toEqual([undeclared]);
    expect(partition.unhosted.map((entry) => entry.description)).toEqual([
      uiWithoutBrowser,
    ]);
  });
});
