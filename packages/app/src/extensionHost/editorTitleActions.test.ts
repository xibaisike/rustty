import { ConfigurationStore } from "@ttyx/extension-host";
import { describe, expect, it, vi } from "vitest";

import type { AppExtensionHosts } from "./appHosts";
import { editorTitleActions } from "./editorTitleActions";

const copier = {
  identifier: { value: "kryzasada.name-path-copier" },
  main: "./out/extension.js",
  contributes: {
    configuration: {
      properties: {
        "acme.copy.enabled": { default: true },
        "acme.copy.icon": { default: "files" },
      },
    },
    commands: [
      {
        command: "acme.copy",
        title: "Copy Absolute Path",
        icon: "$(files)",
      },
      {
        command: "acme.copy.icon.location",
        title: "Copy Absolute Path",
        icon: "$(location)",
      },
    ],
    menus: {
      "editor/title": [
        {
          command: "acme.copy",
          group: "navigation@1",
          when: "resourceScheme == vscode-remote && config.acme.copy.enabled && config.acme.copy.icon == 'files'",
        },
        {
          command: "acme.copy.icon.location",
          group: "navigation@2",
          when: "config.acme.copy.icon == 'location'",
        },
      ],
    },
  },
};

interface StubOptions {
  readonly extensions?: readonly unknown[];
  readonly running?: readonly string[];
  readonly configuration?: ConfigurationStore | null;
  readonly execute?: (id: string) => Promise<unknown>;
}

function stubHosts({
  extensions = [copier],
  running = ["node"],
  configuration = null,
  execute = async () => undefined,
}: StubOptions = {}): AppExtensionHosts {
  return {
    state: () => ({
      scan: { authority: "ttyx", extensions },
      partition: null,
      running,
      unavailable: null,
      failures: [],
      mismatches: [],
    }),
    configuration: () => configuration,
    executeCommand: (id: string) => execute(id),
  } as unknown as AppExtensionHosts;
}

/** The store the hosts answer `config.` keys from, with the contributed defaults. */
function storeOf(defaults: Record<string, unknown>): ConfigurationStore {
  return new ConfigurationStore({ initial: { defaults } });
}

const actionsOf = (hosts: AppExtensionHosts, path = "src/main.ts") =>
  editorTitleActions({ hosts, path, languageId: "typescript" });

describe("the editor title's contributed actions", () => {
  it("reads a placed command as a header action and runs it when selected", async () => {
    const execute = vi.fn(async () => undefined);
    const hosts = stubHosts({
      configuration: storeOf({
        "acme.copy.enabled": true,
        "acme.copy.icon": "files",
      }),
      execute,
    });

    const actions = actionsOf(hosts);

    expect(actions).toHaveLength(1);
    expect(actions[0].id).toBe("acme.copy");
    expect(actions[0].label).toBe("Copy Absolute Path");
    expect(actions[0].icon).toBe("file-list-3");
    expect(actions[0].codicon).toBe("files");
    actions[0].onSelect?.();
    await vi.waitFor(() => expect(execute).toHaveBeenCalledWith("acme.copy"));
  });

  it("places an item only while its settings hold", () => {
    const disabled = stubHosts({
      configuration: storeOf({
        "acme.copy.enabled": false,
        "acme.copy.icon": "files",
      }),
    });
    expect(actionsOf(disabled)).toEqual([]);

    // A value an extension wrote wins over the default it contributed.
    const store = storeOf({
      "acme.copy.enabled": true,
      "acme.copy.icon": "files",
    });
    store.update({ target: null, key: "acme.copy.enabled", value: false });
    expect(actionsOf(stubHosts({ configuration: store }))).toEqual([]);
  });

  it("places nothing for an extension no running kind hosts", () => {
    expect(actionsOf(stubHosts({ running: [] }))).toEqual([]);
  });

  it("draws a codicon the kit has no glyph for with the fallback", () => {
    const hosts = stubHosts({
      configuration: storeOf({
        "acme.copy.enabled": true,
        "acme.copy.icon": "location",
      }),
    });

    expect(actionsOf(hosts).map((action) => action.icon)).toEqual(["file-2"]);
    expect(actionsOf(hosts).map((action) => action.codicon)).toEqual([
      "location",
    ]);
  });

  it("answers the document keys an item's clause reads", () => {
    const hosts = stubHosts({
      extensions: [
        {
          identifier: { value: "acme.paths" },
          main: "./out/extension.js",
          contributes: {
            commands: [
              { command: "acme.copy", title: "Copy", icon: "$(copy)" },
            ],
            menus: {
              "editor/title": [
                {
                  command: "acme.copy",
                  group: "navigation",
                  when: "resourceScheme == vscode-remote && resourceFilename == main.ts && resourceExtname == .ts && resourceLangId == typescript",
                },
              ],
            },
          },
        },
      ],
    });

    expect(actionsOf(hosts)).toHaveLength(1);
    expect(actionsOf(hosts, "src/other.js")).toEqual([]);
  });
});
