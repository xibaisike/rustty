import { NID, type Rpc } from "@ttyx/vscode-protocol";
import { describe, expect, it } from "vitest";
import readme from "../README.md?raw";
import {
  PerformanceMarks,
  performanceMarksHandler,
} from "../src/initialization/index.js";
import { asBrowserUriHandler } from "../src/services/browser-uri.js";
import { createClipboardServices } from "../src/services/clipboard/index.js";
import { createCommandsServices } from "../src/services/commands/index.js";
import { createConfigurationServices } from "../src/services/configuration/index.js";
import { createEditorServices } from "../src/services/editor/index.js";
import { createEditorTabsServices } from "../src/services/editor-tabs/index.js";
import { createFileSystemServices } from "../src/services/file-system/index.js";
import { createLoggerServices } from "../src/services/logger/index.js";
import { MAIN_THREAD_METHODS } from "../src/services/main-thread-methods.js";
import { createOutputServices } from "../src/services/output/index.js";
import {
  type ServiceHandler,
  ServiceRegistry,
} from "../src/services/registry.js";
import { createStatusBarServices } from "../src/services/status-bar/index.js";
import { createStorageServices } from "../src/services/storage/index.js";
import { createWindowServices } from "../src/services/window/index.js";
import { createWorkspaceServices } from "../src/services/workspace/index.js";
import type { UriComponents } from "../src/uri.js";

/** A port the test never calls: it reads which handlers exist, not what they do. */
const unused = <T>(): T =>
  new Proxy({}, { get: () => () => undefined }) as unknown as T;

const root: UriComponents = {
  $mid: 1,
  scheme: "vscode-remote",
  authority: "ttyx",
  path: "/workspace",
  query: "",
  fragment: "",
};

/** Every service the package ships handlers for, wired as a session wires them. */
function implementedRegistry(): ServiceRegistry {
  const rpc = unused<Rpc>();
  const registry = new ServiceRegistry();
  const implement = (
    handlers: Readonly<
      Record<string, Readonly<Record<string, ServiceHandler>>>
    >,
  ): void => {
    for (const [service, methods] of Object.entries(handlers)) {
      registry.implement(service, { ...methods });
    }
  };

  implement(createClipboardServices({ port: unused() }).handlers);
  implement(createCommandsServices({ port: unused(), rpc }).handlers);
  implement(createConfigurationServices({ store: unused(), rpc }).handlers);
  implement(createEditorServices({ port: unused(), rpc }).handlers);
  implement(createEditorTabsServices({ port: unused(), rpc }).handlers);
  implement(createFileSystemServices({ port: unused(), root }).handlers);
  implement(createLoggerServices().handlers);
  implement(createOutputServices({ port: unused() }).handlers);
  implement(createStatusBarServices({ port: unused() }).handlers);
  implement(createStorageServices({ port: unused() }).handlers);
  implement(createWindowServices({ port: unused() }).handlers);
  implement(createWorkspaceServices({ port: unused(), root }).handlers);
  implement({
    MainThreadExtensionService: {
      $asBrowserUri: asBrowserUriHandler({
        basePath: "",
        origin: "https://ttyx.example",
      }),
      $setPerformanceMarks: performanceMarksHandler(new PerformanceMarks()),
    },
  });
  return registry;
}

interface DocumentedService {
  readonly service: string;
  readonly implemented: readonly string[];
  readonly unsupported: readonly string[];
}

/** The rows of the README's implemented-service table. */
function documentedServices(): DocumentedService[] {
  const methods = (cell: string): string[] =>
    [...cell.matchAll(/`(\$\w+)`/g)].map((found) => found[1]);
  const rows: DocumentedService[] = [];
  for (const line of readme.split("\n")) {
    const row = /^\| `(MainThread\w+)` \| (.+?) \| (.+?) \|$/.exec(line.trim());
    if (!row) continue;
    rows.push({
      service: row[1],
      implemented: methods(row[2]),
      unsupported: methods(row[3]),
    });
  }
  return rows;
}

const nidOf = (service: string): number =>
  (NID as Readonly<Record<string, number>>)[service];

describe("the README's implemented services", () => {
  const documented = documentedServices();
  const registry = implementedRegistry();

  it("names services the table declares", () => {
    expect(documented.length).toBeGreaterThan(0);
    for (const row of documented) {
      expect(Object.hasOwn(MAIN_THREAD_METHODS, row.service)).toBe(true);
    }
  });

  it("accounts for every method the table declares for a service it names", () => {
    for (const row of documented) {
      const named = [...row.implemented, ...row.unsupported].sort();
      expect(named).toEqual(
        Object.keys(MAIN_THREAD_METHODS[row.service]).sort(),
      );
      expect(row.implemented).toHaveLength(new Set(row.implemented).size);
      expect(row.unsupported).toHaveLength(new Set(row.unsupported).size);
    }
  });

  it("matches what the factories implement", () => {
    for (const row of documented) {
      for (const method of row.implemented) {
        expect(registry.resolve(nidOf(row.service), method)).toMatchObject({
          status: "implemented",
          service: row.service,
          method,
        });
      }
      for (const method of row.unsupported) {
        expect(registry.resolve(nidOf(row.service), method)).toMatchObject({
          status: "unsupported",
          service: row.service,
          method,
        });
      }
    }
  });

  it("leaves no implemented method undocumented", () => {
    const undocumented: string[] = [];
    for (const [service, methods] of Object.entries(MAIN_THREAD_METHODS)) {
      for (const method of Object.keys(methods)) {
        if (registry.resolve(nidOf(service), method).status !== "implemented")
          continue;
        const row = documented.find((entry) => entry.service === service);
        if (!row?.implemented.includes(method)) {
          undocumented.push(`${service}.${method}`);
        }
      }
    }
    expect(undocumented).toEqual([]);
  });
});
