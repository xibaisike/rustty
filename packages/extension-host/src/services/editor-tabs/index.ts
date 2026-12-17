import { NID, type Rpc } from "@ttyx/vscode-protocol";
import { argsOf, listOf } from "../args.js";
import type { ServiceHandler } from "../registry.js";
import type {
  EditorTabGroupState,
  EditorTabState,
  EditorTabsPort,
} from "./port.js";

export interface EditorTabsServicesOptions {
  /** ttyx's own tabs, as the service reports them to the extension host. */
  readonly port: EditorTabsPort;
  /** The host side of the call protocol, for the model the service pushes. */
  readonly rpc: Rpc;
}

export interface EditorTabsServices {
  /** The handlers to implement the editor tabs' main-thread service with. */
  readonly handlers: {
    readonly MainThreadEditorTabs: Record<string, ServiceHandler>;
  };
  /** Reports the tab state the extension host has not been told. */
  sync(): Promise<void>;
  /** Stops following ttyx's tabs. */
  dispose(): void;
}

/** The protocol's editor-input kinds: a text document and a terminal. */
const TEXT_INPUT = 1;
const TERMINAL_INPUT = 8;

function tabDto(tab: EditorTabState): unknown {
  return {
    id: tab.id,
    label: tab.label,
    isActive: tab.isActive,
    isDirty: tab.isDirty,
    isPinned: tab.isPinned,
    isPreview: tab.isPreview,
    input:
      tab.input.kind === "terminal"
        ? { kind: TERMINAL_INPUT }
        : { kind: TEXT_INPUT, uri: tab.input.uri },
  };
}

function tabIdsOf(value: unknown): string[] {
  const ids = listOf(value);
  for (const id of ids) {
    if (typeof id !== "string") {
      throw new Error("the call names a tab that is not an identifier");
    }
  }
  return [...(ids as readonly string[])];
}

function groupIdsOf(value: unknown): number[] {
  const ids = listOf(value);
  for (const id of ids) {
    if (typeof id !== "number") {
      throw new Error("the call names a group that is not an identifier");
    }
  }
  return [...(ids as readonly number[])];
}

/**
 * `MainThreadEditorTabs`: the tabs an extension sees, and the calls that close
 * them. The extension host is told the whole model whenever ttyx's tabs
 * change — the runtime reconciles the groups and tabs it already holds by
 * their identifiers, so a model may be pushed as often as the state changes.
 *
 * A group is numbered the first time the service sees it, and keeps that
 * number for as long as the service lives: the extension host keys its groups
 * by it.
 */
export function createEditorTabsServices({
  port,
  rpc,
}: EditorTabsServicesOptions): EditorTabsServices {
  const numbers = new Map<string, number>();
  let nextNumber = 0;

  const numberOf = (id: string): number => {
    const known = numbers.get(id);
    if (known !== undefined) return known;
    const number = nextNumber++;
    numbers.set(id, number);
    return number;
  };

  const nameOf = (number: number): string | null => {
    for (const [id, known] of numbers) {
      if (known === number) return id;
    }
    return null;
  };

  const modelOf = (groups: readonly EditorTabGroupState[]): unknown[] =>
    groups.map((group) => ({
      groupId: numberOf(group.id),
      isActive: group.isActive,
      viewColumn: group.viewColumn,
      tabs: group.tabs.map(tabDto),
    }));

  // Every push goes through one queue, so the extension host observes the tab
  // state in the order ttyx changed it. A push the extension host refuses is
  // dropped: it must not take ttyx's own tabs down.
  let tail: Promise<void> = Promise.resolve();
  const enqueue = (task: () => Promise<void>): Promise<void> => {
    const next = tail.then(task).then(
      () => undefined,
      () => undefined,
    );
    tail = next;
    return next;
  };

  let pushed: string | null = null;
  const syncNow = async (): Promise<void> => {
    const groups = port.state();
    // The runtime refuses a model that names no active group, so a state that
    // names none waits for the next change rather than being pushed.
    if (!groups.some((group) => group.isActive)) return;
    const model = modelOf(groups);
    const encoded = JSON.stringify(model);
    if (encoded === pushed) return;
    pushed = encoded;
    await rpc
      .call(NID.ExtHostEditorTabs, "$acceptEditorTabModel", [model])
      .then(
        () => undefined,
        () => undefined,
      );
  };

  const unsubscribe = port.onDidChange(() => {
    void enqueue(syncNow);
  });

  return {
    handlers: {
      MainThreadEditorTabs: {
        $closeTab: (_method, args) => {
          const [tabIds] = argsOf(args);
          return port.closeTabs(tabIdsOf(tabIds));
        },
        $closeGroup: (_method, args) => {
          const [groupIds] = argsOf(args);
          const named = groupIdsOf(groupIds).map(nameOf);
          const known = named.filter((id): id is string => id !== null);
          const closed = port.closeGroups(known);
          return closed && known.length === named.length;
        },
      },
    },
    sync: () => enqueue(syncNow),
    dispose: () => unsubscribe(),
  };
}
