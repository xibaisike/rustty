import { describe, expect, it } from "vitest";
import { createWorkspaceServices } from "../src/services/workspace/index.js";
import type { WorkspacePort } from "../src/services/workspace/port.js";
import type { UriComponents } from "../src/uri.js";

const root: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace",
  query: "",
  fragment: "",
};

const uri = (path: string): UriComponents => ({
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path,
  query: "",
  fragment: "",
});

interface Asked {
  readonly folders: readonly string[];
  readonly includes: readonly string[];
}

class RecordingWorkspace implements WorkspacePort {
  readonly asked: Asked[] = [];

  constructor(private readonly exists: boolean) {}

  async checkExists(
    folders: readonly string[],
    includes: readonly string[],
  ): Promise<boolean> {
    this.asked.push({ folders, includes });
    return this.exists;
  }
}

const call = (
  port: WorkspacePort,
  folders: unknown,
  includes: unknown,
): unknown =>
  createWorkspaceServices({
    port,
    root,
  }).handlers.MainThreadWorkspace.$checkExists(
    "$checkExists",
    [folders, includes, undefined],
    undefined,
  );

describe("workspace service", () => {
  it("asks the port about the folders and patterns the call named", async () => {
    const port = new RecordingWorkspace(true);

    await expect(
      call(port, [uri("/workspace"), uri("/workspace/nested")], ["Cargo.toml"]),
    ).resolves.toBe(true);
    expect(port.asked).toEqual([
      { folders: ["", "nested"], includes: ["Cargo.toml"] },
    ]);
  });

  it("answers false when the port found no file", async () => {
    const port = new RecordingWorkspace(false);

    await expect(call(port, [uri("/workspace")], ["**/*.ts"])).resolves.toBe(
      false,
    );
  });

  it("skips a folder outside the workspace rather than refusing the call", async () => {
    const port = new RecordingWorkspace(true);

    await expect(
      call(
        port,
        [uri("/etc"), uri("/workspace-folder"), "not a uri", uri("/workspace")],
        ["Cargo.toml"],
      ),
    ).resolves.toBe(true);
    expect(port.asked[0].folders).toEqual([""]);
  });

  it("answers false without asking when nothing is left to look at", async () => {
    const port = new RecordingWorkspace(true);

    expect(call(port, [uri("/etc")], ["Cargo.toml"])).toBe(false);
    expect(call(port, [uri("/workspace")], [])).toBe(false);
    expect(call(port, [], ["Cargo.toml"])).toBe(false);
    expect(call(port, "not a list", "not a list")).toBe(false);

    expect(port.asked).toEqual([]);
  });

  it("keeps only the patterns that are strings", async () => {
    const port = new RecordingWorkspace(false);

    await call(port, [uri("/workspace")], [42, null, "Cargo.toml"]);

    expect(port.asked[0].includes).toEqual(["Cargo.toml"]);
  });

  it("answers a failure of the port with the failure", async () => {
    const refusing: WorkspacePort = {
      checkExists: () => Promise.reject(new Error("the search failed")),
    };

    await expect(
      call(refusing, [uri("/workspace")], ["Cargo.toml"]),
    ).rejects.toThrow("the search failed");
  });
});
