/**
 * Two registered projects in one session (change add-projects, task 7.1):
 * the explorer, the editor and the extension host must all address the
 * active project, and must follow it when the user switches — with nothing
 * after the switch reaching back into the project that was left.
 */

import { MessageChannel } from "node:worker_threads";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => {
  const hubs: { project: string; path: string; closed: boolean }[] = [];
  return {
    hubs,
    WatchHub: class {
      closed = false;
      constructor(
        readonly project: string,
        readonly path: string,
      ) {
        hubs.push(
          this as unknown as { project: string; path: string; closed: boolean },
        );
      }
      start(): void {}
      close(): void {
        this.closed = true;
      }
    },
  };
});

// The watch stream is an EventSource hub; jsdom has none.
vi.mock("../components/filesystem/WatchHub", () => ({ WatchHub: h.WatchHub }));
// The editor surface needs a served monaco artifact; the seam captures props.
vi.mock(
  "@ttyx/ui-kit/monaco",
  async () => await import("../testkit/kitMonaco"),
);
// No language server in this session: the editor stays syntax-only.
vi.mock("../lsp/lspSessionManager", () => ({
  lspSessionManager: {
    acquire: vi.fn(),
    workspacePathForUri: vi.fn(() => null),
    subscribeSessions: () => () => {},
    isStoppedForDocument: () => false,
  },
}));

import {
  pipeScanOf,
  scanOf,
  transportFactory,
  workerExtension,
  workerInitData,
} from "../../../vscode/browser/tests/support.js";
import { FileEditor } from "../components/filesystem/FileEditor";
import { FileExplorerPanel } from "../components/filesystem/FileExplorerPanel";
import {
  __resetAppExtensionHostsForTests,
  createAppExtensionHosts,
} from "../extensionHost/appHosts";
import {
  __resetExtensionHostForTests,
  loadExtensionHostFlag,
} from "../extensionHost/hostSessions";
import {
  latestCodeEditorProps,
  resetKitMonacoCapture,
} from "../testkit/kitMonaco";
import { projectsApi } from "./ProjectsController";
import { __resetProjectsForTests } from "./projectsStore";

// jsdom has no message ports, which the worker fake carries its frames over,
// and the bytes those ports deliver belong to Node's realm.
const native = {
  ArrayBuffer: Buffer.alloc(0).buffer.constructor,
  Uint8Array: Object.getPrototypeOf(Buffer),
};

function stubNodeRealms(): void {
  vi.stubGlobal("MessageChannel", MessageChannel);
  vi.stubGlobal("ArrayBuffer", native.ArrayBuffer);
  vi.stubGlobal("Uint8Array", native.Uint8Array);
}

interface Entry {
  name: string;
  path: string;
  type: "file" | "directory";
}

interface ProjectFixture {
  root: string;
  entries: Entry[];
  files: Record<string, string>;
}

/** Two projects, each with its own root, its own tree and its own text. */
const PROJECTS: Record<string, ProjectFixture> = {
  alpha: {
    root: "/srv/alpha",
    entries: [
      { name: "doc.md", path: "doc.md", type: "file" },
      { name: "alpha-only.md", path: "alpha-only.md", type: "file" },
    ],
    files: { "doc.md": "alpha body" },
  },
  beta: {
    root: "/srv/beta",
    entries: [
      { name: "doc.md", path: "doc.md", type: "file" },
      { name: "beta-only.md", path: "beta-only.md", type: "file" },
    ],
    files: { "doc.md": "beta body" },
  },
};

/** Every URL the session asked for, in order. */
const requests: string[] = [];

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

function stubServer(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.toString()
            : input.url;
      requests.push(raw);
      const url = new URL(raw, "http://localhost:3000");
      const project = url.searchParams.get("project") ?? "";

      if (url.pathname === "/api/vscode/status") {
        return json({
          configured: true,
          state: "running",
          pid: 4242,
          baseUrl: "http://127.0.0.1:9000",
          relayAddress: null,
          restarts: 0,
          lastError: null,
          browserExtensionHost: true,
          extensionsDir: "/srv/extensions",
        });
      }
      if (url.pathname === "/token") return json({ token: "dXNlcjpwYXNz" });
      if (url.pathname === "/api/vscode/scan-extensions") {
        return json(scanOf([workerExtension]));
      }
      if (url.pathname === "/api/files/root") {
        return json({ path: PROJECTS[project]?.root ?? "/srv/unknown" });
      }
      if (url.pathname === "/api/files/tree") {
        const path = url.searchParams.get("path") ?? "";
        const entries = path === "" ? (PROJECTS[project]?.entries ?? []) : [];
        return json({
          path,
          entries: entries.map((entry) => ({
            ...entry,
            mtime: "2026-01-01T00:00:00Z",
          })),
        });
      }
      if (url.pathname === "/api/files/text") {
        const path = url.searchParams.get("path") ?? "";
        const content = PROJECTS[project]?.files[path];
        if (content === undefined) {
          return json({ error: "not_found", message: "Missing", path }, 404);
        }
        return json({
          path,
          content,
          encoding: "utf-8",
          size: content.length,
          mtime: "",
          etag: `etag-${project}`,
        });
      }
      if (url.pathname === "/api/files/mkdir") {
        return json({ path: url.searchParams.get("path") ?? "" });
      }
      return json({ error: "not_found", message: "unmocked" }, 404);
    }),
  );
}

beforeEach(() => {
  stubNodeRealms();
  __resetExtensionHostForTests();
  __resetAppExtensionHostsForTests();
  __resetProjectsForTests();
  localStorage.clear();
  resetKitMonacoCapture();
  requests.length = 0;
  h.hubs.length = 0;
  stubServer();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  __resetProjectsForTests();
});

describe("two registered projects in one session", () => {
  it("the explorer, the editor and the extension host all address the active project", async () => {
    projectsApi.setProjects([
      { id: "alpha", alias: "Alpha", path: "/srv/alpha" },
      { id: "beta", alias: "Beta", path: "/srv/beta" },
    ]);
    projectsApi.chooseProject("alpha");

    const factory = transportFactory(pipeScanOf([workerExtension]));
    const hosts = createAppExtensionHosts({ transports: factory.transports });
    await loadExtensionHostFlag();
    const first = await hosts.rebootstrap();
    expect(first.running).toEqual(["worker"]);
    expect(
      workerInitData(factory.workers[0]).workspace.folders[0].uri.path,
    ).toBe("/srv/alpha");

    render(
      <>
        <FileExplorerPanel />
        <FileEditor path="doc.md" />
      </>,
    );

    // The tree, the editor and the watch stream all read the first project.
    await screen.findByText("alpha-only.md");
    expect(screen.queryByText("beta-only.md")).toBeNull();
    await waitFor(() =>
      expect(latestCodeEditorProps()?.value).toBe("alpha body"),
    );
    expect(h.hubs.at(-1)?.project).toBe("alpha");
    expect(requests.some((url) => url.includes("project=alpha"))).toBe(true);
    expect(requests.some((url) => url.includes("project=beta"))).toBe(false);

    const beforeSwitch = requests.length;
    act(() => projectsApi.chooseProject("beta"));

    // The explorer re-roots, the editor re-reads, the extension host
    // bootstraps again against the new root.
    await screen.findByText("beta-only.md");
    expect(screen.queryByText("alpha-only.md")).toBeNull();
    await waitFor(() =>
      expect(latestCodeEditorProps()?.value).toBe("beta body"),
    );
    expect(h.hubs[0]?.closed).toBe(true);
    expect(h.hubs.at(-1)?.project).toBe("beta");

    await vi.waitFor(() => expect(factory.workers).toHaveLength(2));
    await vi.waitFor(() =>
      expect(factory.workers[0].worker.terminated).toBe(true),
    );
    expect(
      workerInitData(factory.workers[1]).workspace.folders[0].uri.path,
    ).toBe("/srv/beta");

    // Nothing issued after the switch names the project that was left.
    const afterSwitch = requests.slice(beforeSwitch);
    expect(afterSwitch.some((url) => url.includes("project=beta"))).toBe(true);
    expect(afterSwitch.some((url) => url.includes("project=alpha"))).toBe(
      false,
    );

    hosts.end("the test ended");
  });
});
