import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchExtensionScan, operatorInstalled } from "../scan.js";
import {
  environment,
  nodeExtension,
  SCAN_URL,
  scanOf,
  workerExtension,
} from "./support.js";

const scan = {
  authority: "ttyx",
  environment,
  extensions: [workerExtension, nodeExtension],
};

const respond = (body: unknown, status = 200): void => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the scan fetch", () => {
  it("reads the authority, the environment and the descriptions", async () => {
    respond(scan);

    await expect(fetchExtensionScan(SCAN_URL)).resolves.toEqual({
      authority: "ttyx",
      environment,
      extensions: [workerExtension, nodeExtension],
    });
  });

  it("reports the reason the server refused with", async () => {
    respond({ message: "the VS Code server is not running" }, 503);

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the VS Code server is not running",
    );
  });

  it("reports the status when a refusal carries no reason", async () => {
    respond({}, 502);

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the request failed with status 502",
    );
  });

  it("reports a response that carries no JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<html>", { status: 200 })),
    );

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the response carried no JSON",
    );
  });

  it("refuses a scan with no remote authority", async () => {
    respond({ ...scan, authority: "" });

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the scan carries no remote authority",
    );
  });

  it("refuses a scan with no environment data", async () => {
    respond({ authority: "ttyx", extensions: [] });

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the scan carries no environment data",
    );
  });

  it("refuses a scan with no extension descriptions", async () => {
    respond({ authority: "ttyx", environment, extensions: null });

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the scan carries no extension descriptions",
    );
  });

  it("refuses a response that is not a scan at all", async () => {
    respond("not a scan");

    await expect(fetchExtensionScan(SCAN_URL)).rejects.toThrow(
      "the scan response is malformed",
    );
  });
});

describe("the operator-installed scan", () => {
  it("leaves out the runtime's built-in extensions", () => {
    const builtin = { ...workerExtension, isBuiltin: true };
    const userBuiltin = { ...nodeExtension, isUserBuiltin: true };

    expect(
      operatorInstalled(scanOf([builtin, workerExtension, userBuiltin, nodeExtension]))
        .extensions,
    ).toEqual([workerExtension, nodeExtension]);
  });

  it("keeps the authority and the environment as they were", () => {
    const filtered = operatorInstalled(scanOf([{ ...workerExtension, isBuiltin: true }]));

    expect(filtered.authority).toBe("ttyx");
    expect(filtered.environment).toEqual(environment);
    expect(filtered.extensions).toEqual([]);
  });

  it("keeps a description that declares no builtin flag", () => {
    expect(operatorInstalled(scan).extensions).toEqual(scan.extensions);
  });
});
