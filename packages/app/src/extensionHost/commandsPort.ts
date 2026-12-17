/**
 * The commands ttyx implements itself, as the extension host's command port
 * (change add-app-extension-host, task 4.1): the command palette's registry,
 * which an extension reaches by id through `vscode.commands.executeCommand`.
 * Commands an extension registered are not listed here — the session's own
 * command service runs those in the extension host.
 */

import type { CommandsPort } from "@ttyx/extension-host";

import { listCommands } from "../commands/registry";

export function createCommandsPort(): CommandsPort {
  return {
    list: () => listCommands().map((command) => command.id),
    execute: async (id) => {
      const command = listCommands().find((entry) => entry.id === id);
      if (!command) throw new Error(`ttyx implements no command ${id}`);
      // A palette action takes no arguments.
      command.run();
      return undefined;
    },
  };
}