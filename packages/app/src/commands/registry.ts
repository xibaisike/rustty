/**
 * Command registry (add-workspace-content-search, design D7): the command
 * palette's command-mode backing store. Stable ids map to titles and
 * actions; the palette matches titles case-insensitively and never reaches
 * into feature code itself — later features register their own commands
 * without touching the palette. Mirrored on SidebarRegistry's shape:
 * insertion-ordered list, duplicate ids refused with a console.warn, a
 * test seam restoring the seed-only state.
 */

import { activateSidebarPanel } from "../dock/sidebarActions";
import { requestSearchMode } from "../files/searchIntents";
import { requestSettingsOpen } from "../settings/settingsIntents";

export interface Command {
  /** Stable, unique id — the registry key and the duplicate-guard subject. */
  id: string;
  /** What command mode matches (case-insensitive substring) and displays. */
  title: string;
  /** The action; must not throw (a throw surfaces to the caller unchanged). */
  run: () => void;
}

const commands: Command[] = [];

/**
 * Register a command. A duplicate id is refused with a console.warn — the
 * first registration wins, exactly like SidebarRegistry.
 */
export function registerCommand(command: Command): void {
  if (commands.some((entry) => entry.id === command.id)) {
    console.warn(
      `[CommandRegistry] Duplicate command id "${command.id}" — ignoring.`,
    );
    return;
  }
  commands.push(command);
}

/** Every registered command, in registration order. */
export function listCommands(): readonly Command[] {
  return commands;
}

/**
 * Removes a command by id — the inverse a dynamic source needs when its
 * command goes away. Returns whether the id was registered.
 */
export function unregisterCommand(id: string): boolean {
  const index = commands.findIndex((command) => command.id === id);
  if (index === -1) return false;
  commands.splice(index, 1);
  return true;
}

/**
 * Command-mode matching: case-insensitive substring over titles. An empty
 * (or whitespace-only) needle lists every command, so a bare `>` query
 * shows the full registry.
 */
export function matchCommands(needle: string): Command[] {
  const normalized = needle.trim().toLowerCase();
  if (normalized.length === 0) return [...commands];
  return commands.filter((command) =>
    command.title.toLowerCase().includes(normalized),
  );
}

/** The built-in commands, seeded on module init and after a test reset. */
function seedCommands(): void {
  registerCommand({
    id: "search.content",
    title: "Find in Files",
    run: () => requestSearchMode("content"),
  });
  registerCommand({
    id: "search.filename",
    title: "Find Files by Name",
    run: () => requestSearchMode("filename"),
  });
  registerCommand({
    id: "sidebar.files",
    title: "Files",
    run: () => activateSidebarPanel("right", "files"),
  });
  registerCommand({
    id: "settings.open",
    title: "Settings",
    run: () => requestSettingsOpen(),
  });
}

seedCommands();

/**
 * Test seam: restore the registry to its just-imported state — the seeds
 * above, nothing a test registered on top.
 */
export function __resetCommandsForTests(): void {
  commands.length = 0;
  seedCommands();
}
