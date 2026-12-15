/**
 * Extension commands → palette registry bridge.
 *
 * A session's extension host registers its commands with the relay
 * (`vscode.commands.registerCommand`); the session manager holds them per
 * session. This module mirrors that list into the command palette's registry:
 * a command joins when a live session registers it and leaves when the last
 * session drops it (unregistered, or the session died). The palette and its
 * model know nothing about sessions.
 */

import { toast } from "@ttyx/ui-kit";

import { lspSessionManager } from "../lsp/lspSessionManager";
import { listCommands, registerCommand, unregisterCommand } from "./registry";

/** Ids this bridge put in the registry. An id already registered by a
 * built-in or another feature is left alone, both ways. */
const owned = new Set<string>();
let stop: (() => void) | null = null;

function release(): void {
  stop?.();
  stop = null;
  for (const id of owned) unregisterCommand(id);
  owned.clear();
}

/**
 * Mirrors the sessions' registered commands into the palette registry and
 * keeps them in sync for as long as the app runs. Safe to call again: the
 * previous subscription and its registrations are released first.
 */
export function syncExtensionCommands(): void {
  release();
  const apply = () => {
    const next = lspSessionManager.extensionCommands();
    const live = new Set(next.map((command) => command.id));
    for (const id of [...owned]) {
      if (live.has(id)) continue;
      owned.delete(id);
      unregisterCommand(id);
    }
    for (const command of next) {
      if (owned.has(command.id)) continue;
      if (listCommands().some((entry) => entry.id === command.id)) continue;
      owned.add(command.id);
      registerCommand({
        id: command.id,
        // The relay reports registrations, not manifest titles; the id is what
        // the extension host itself answers to.
        title: command.id,
        run: () => {
          void lspSessionManager
            .executeExtensionCommand(command.id)
            .catch((error: unknown) => {
              toast.error(`Command "${command.id}" failed`, {
                description: error instanceof Error ? error.message : undefined,
              });
            });
        },
      });
    }
  };
  stop = lspSessionManager.subscribeSessions(apply);
  apply();
}

/** Test seam: drop the subscription and every command it registered. */
export function __resetExtensionCommandsForTests(): void {
  release();
}
