/**
 * The icon actions an installed extension contributes to an editor's title
 * bar, read from the descriptions the host was initialized from.
 *
 * An extension declares the actions twice: `contributes.commands` names a
 * command, its title and its icon, and `contributes.menus["editor/title"]`
 * places that command in the editor's title bar under a `when` clause and a
 * group. The title bar shows the items of the `navigation` group as icons —
 * every other group belongs to the overflow menu a title bar hides behind its
 * own control, which ttyx's header has no room for — so only those are read
 * here.
 *
 * A `when` clause is read by the same grammar a contributed keybinding's is,
 * against the context keys the caller reports; a clause that cannot be read
 * never holds, so an item ttyx cannot place is never shown.
 */

import { asObject } from "@ttyx/vscode-protocol";

import { compileWhen } from "../keyboard/when.js";

/** One icon action an extension contributes to an editor's title bar. */
export interface ContributedEditorTitleAction {
  readonly command: string;
  /** The command's own title, or its id when it declares none. */
  readonly title: string;
  /** The codicon the command declares — `files` for `$(files)` — or null. */
  readonly icon: string | null;
  /** The order the item declares in its group; 0 when it declares none. */
  readonly order: number;
}

/** The group whose items an editor's title bar shows as icons. */
const NAVIGATION_GROUP = "navigation";

interface DeclaredCommand {
  readonly title: string;
  readonly icon: string | null;
}

/** The codicon an icon string names, or null when it names no codicon. */
function codiconOf(icon: unknown): string | null {
  if (typeof icon !== "string") return null;
  const named = /^\$\(([^)]+)\)$/.exec(icon.trim());
  return named ? named[1] : null;
}

/** Every command the descriptions declare, by id. */
function commandsOf(
  extensions: readonly unknown[],
): Map<string, DeclaredCommand> {
  const commands = new Map<string, DeclaredCommand>();
  for (const extension of extensions) {
    const contributes = asObject(asObject(extension)?.contributes);
    const declared = contributes?.commands;
    if (!Array.isArray(declared)) continue;
    for (const entry of declared) {
      const record = asObject(entry);
      if (!record || typeof record.command !== "string") continue;
      const title =
        typeof record.title === "string" && record.title !== ""
          ? record.title
          : record.command;
      commands.set(record.command, {
        title,
        icon: codiconOf(record.icon),
      });
    }
  }
  return commands;
}

/** The order a group declares — `navigation@2` orders by 2 — or 0. */
function orderOf(group: string): number {
  const at = group.indexOf("@");
  if (at < 0) return 0;
  const order = Number.parseInt(group.slice(at + 1), 10);
  return Number.isNaN(order) ? 0 : order;
}

interface Candidate {
  readonly action: ContributedEditorTitleAction;
  /** Where the item was declared, which settles two items of one order. */
  readonly index: number;
}

/**
 * The title-bar actions the extensions contribute for the context keys
 * `lookup` answers, in the order the title bar shows them. An item whose
 * command no description declares is left out, the way the runtime leaves it
 * out; a command two items place keeps the first of them.
 */
export function contributedEditorTitleActions(
  extensions: readonly unknown[],
  lookup: (key: string) => unknown,
): readonly ContributedEditorTitleAction[] {
  const commands = commandsOf(extensions);
  const candidates: Candidate[] = [];
  let index = 0;
  for (const extension of extensions) {
    const contributes = asObject(asObject(extension)?.contributes);
    const menus = asObject(contributes?.menus);
    const items = menus?.["editor/title"];
    if (!Array.isArray(items)) continue;
    for (const entry of items) {
      index += 1;
      const record = asObject(entry);
      if (!record || typeof record.command !== "string") continue;
      const declared = commands.get(record.command);
      if (!declared) continue;
      const group = typeof record.group === "string" ? record.group : "";
      if (group.split("@")[0] !== NAVIGATION_GROUP) continue;
      if (typeof record.when === "string" && !compileWhen(record.when)(lookup))
        continue;
      candidates.push({
        action: {
          command: record.command,
          title: declared.title,
          icon: declared.icon,
          order: orderOf(group),
        },
        index,
      });
    }
  }
  candidates.sort(
    (left, right) =>
      left.action.order - right.action.order || left.index - right.index,
  );
  const seen = new Set<string>();
  const actions: ContributedEditorTitleAction[] = [];
  for (const candidate of candidates) {
    if (seen.has(candidate.action.command)) continue;
    seen.add(candidate.action.command);
    actions.push(candidate.action);
  }
  return actions;
}
