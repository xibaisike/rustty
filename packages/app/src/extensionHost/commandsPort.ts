/**
 * The commands ttyx implements itself, as the extension host's command port
 * (change add-app-extension-host, task 4.1): the command palette's registry,
 * which an extension reaches by id through `vscode.commands.executeCommand`,
 * and the editor actions of the mounted Monaco editors, which an extension
 * names the way it names an action of a workbench editor.
 *
 * The editor's own handlers — typing, pasting, cutting and the composition
 * handlers — are reached the way the workbench reaches them, by the
 * `default:`-prefixed id an extension hands a key back through when it lets
 * the key reach the editor after all.
 * Commands an extension registered are not listed here — the session's own
 * command service runs those in the extension host.
 */

import type { CommandsPort } from "@ttyx/extension-host";
import type { IEditorAction, IStandaloneCodeEditor } from "@ttyx/ui-kit/monaco";

import { listCommands } from "../commands/registry";
import { type EditorRegistry, editorRegistry } from "./editorRegistry";

/** The handlers an editor implements itself, which `trigger` runs. */
const EDITOR_HANDLERS = new Set([
  "type",
  "replacePreviousChar",
  "compositionType",
  "compositionStart",
  "compositionEnd",
  "paste",
  "cut",
]);

/** The handler an id names, with the `default:` a workbench command wears. */
function handlerOf(id: string): string | null {
  const name = id.startsWith("default:") ? id.slice("default:".length) : id;
  return EDITOR_HANDLERS.has(name) ? name : null;
}

/**
 * The editor an editor action runs on: the one the user focused last, or the
 * one mounted last when none was focused yet.
 */
function actionTarget(registry: EditorRegistry): IStandaloneCodeEditor | null {
  const active = registry.activeId();
  const focused = active === null ? null : registry.get(active);
  if (focused) return focused.handle.editor;
  const mounted = registry.list();
  const newest = mounted[mounted.length - 1];
  return newest?.handle.editor ?? null;
}

export function createCommandsPort(
  registry: EditorRegistry = editorRegistry,
): CommandsPort {
  const actionOf = (id: string): IEditorAction | null =>
    actionTarget(registry)?.getAction(id) ?? null;

  return {
    list: () => listCommands().map((command) => command.id),
    supports: (id) => handlerOf(id) !== null || actionOf(id) !== null,
    execute: async (id, args) => {
      const command = listCommands().find((entry) => entry.id === id);
      if (command) {
        // A palette action takes no arguments.
        command.run();
        return undefined;
      }
      const editor = actionTarget(registry);
      if (!editor) throw new Error("ttyx has no editor mounted");
      const handler = handlerOf(id);
      if (handler) {
        editor.trigger("ttyx", handler, args[0]);
        return undefined;
      }
      const action = editor.getAction(id);
      if (!action) throw new Error(`ttyx implements no command ${id}`);
      await action.run(args[0]);
      return undefined;
    },
  };
}
