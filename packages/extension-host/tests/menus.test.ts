import { describe, expect, it } from "vitest";

import { contributedEditorTitleActions } from "../src/menus/index.js";

/** An extension that contributes one command to the editor title bar. */
function extension(
  command: string,
  menu: Record<string, unknown>,
  icon = "$(files)",
): Record<string, unknown> {
  return {
    identifier: { value: "acme.paths" },
    contributes: {
      commands: [{ command, title: "Copy Absolute Path", icon }],
      menus: { "editor/title": [menu] },
    },
  };
}

const actionsOf = (
  extensions: readonly unknown[],
  context: Record<string, unknown> = {},
) => contributedEditorTitleActions(extensions, (key) => context[key]);

describe("the editor title's contributed actions", () => {
  it("reads a navigation item as an icon action", () => {
    const actions = actionsOf([
      extension("acme.paths.copy", {
        command: "acme.paths.copy",
        group: "navigation",
      }),
    ]);

    expect(actions).toEqual([
      {
        command: "acme.paths.copy",
        title: "Copy Absolute Path",
        icon: "files",
        order: 0,
      },
    ]);
  });

  it("leaves out an item the title bar hides behind its overflow", () => {
    const actions = actionsOf([
      extension("acme.paths.copy", {
        command: "acme.paths.copy",
        group: "1_modification",
      }),
      extension("acme.paths.copy", { command: "acme.paths.copy" }),
    ]);

    expect(actions).toEqual([]);
  });

  it("places an item only while its when clause holds", () => {
    const item = {
      command: "acme.paths.copy",
      group: "navigation@1",
      when: "resourceScheme == file && config.acme.enabled",
    };

    expect(actionsOf([extension("acme.paths.copy", item)])).toEqual([]);
    expect(
      actionsOf([extension("acme.paths.copy", item)], {
        resourceScheme: "file",
        "config.acme.enabled": true,
      }),
    ).toHaveLength(1);
  });

  it("orders items by the order their group declares", () => {
    const extensions = [
      extension("acme.paths.second", {
        command: "acme.paths.second",
        group: "navigation@2",
      }),
      extension("acme.paths.first", {
        command: "acme.paths.first",
        group: "navigation@1",
      }),
    ];

    expect(actionsOf(extensions).map((action) => action.command)).toEqual([
      "acme.paths.first",
      "acme.paths.second",
    ]);
  });

  it("keeps the first item of a command two items place", () => {
    const actions = actionsOf([
      extension("acme.paths.copy", {
        command: "acme.paths.copy",
        group: "navigation@2",
      }),
      extension("acme.paths.copy", {
        command: "acme.paths.copy",
        group: "navigation@1",
      }),
    ]);

    expect(actions).toHaveLength(1);
    expect(actions[0].order).toBe(1);
  });

  it("leaves out an item whose command no description declares", () => {
    const actions = actionsOf([
      {
        contributes: {
          menus: {
            "editor/title": [{ command: "acme.paths.copy", group: "navigation" }],
          },
        },
      },
    ]);

    expect(actions).toEqual([]);
  });

  it("reads no icon from a command that declares none", () => {
    const actions = actionsOf([
      extension(
        "acme.paths.copy",
        { command: "acme.paths.copy", group: "navigation" },
        "images/copy.png",
      ),
    ]);

    expect(actions[0].icon).toBeNull();
  });
});
