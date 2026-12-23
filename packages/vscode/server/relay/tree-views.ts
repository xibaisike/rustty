// `vscode.window.createTreeView` as the relay carries it.
//
// The exthost registers a provider and then answers pulls: the editor asks for
// a view's roots (`ExtHostTreeViews.$getChildren(viewId)`) and for the children
// of the handles it has expanded, and the relay forwards both. Everything the
// exthost pushes on its own — refreshes, titles, messages, badges — is
// forwarded as a notification; the editor re-pulls what it shows.
//
// `reveal()` needs a parent chain the relay cannot resolve, and drag and drop
// needs file data it does not serve: both answer as no-ops rather than failing
// the extension's promise.

import type { MainThreadHandler, Notifier, Rpc } from "@ttyx/vscode-protocol";
import { asObject, NID } from "@ttyx/vscode-protocol";
import type { MarkdownText } from "./markdown.js";
import { markdownText } from "./markdown.js";

export const TREE_VIEW_REGISTER_METHOD = "ttyx/treeView/register";
export const TREE_VIEW_REFRESH_METHOD = "ttyx/treeView/refresh";
export const TREE_VIEW_SET_MESSAGE_METHOD = "ttyx/treeView/setMessage";
export const TREE_VIEW_SET_TITLE_METHOD = "ttyx/treeView/setTitle";
export const TREE_VIEW_SET_BADGE_METHOD = "ttyx/treeView/setBadge";
export const TREE_VIEW_DISPOSE_METHOD = "ttyx/treeView/dispose";
/** Editor → relay requests and notifications. */
export const TREE_VIEW_GET_CHILDREN_METHOD = "ttyx/treeView/getChildren";
export const TREE_VIEW_SET_EXPANDED_METHOD = "ttyx/treeView/setExpanded";
export const TREE_VIEW_SET_SELECTION_METHOD = "ttyx/treeView/setSelection";
export const TREE_VIEW_SET_VISIBLE_METHOD = "ttyx/treeView/setVisible";
export const TREE_VIEW_SET_CHECKBOX_METHOD = "ttyx/treeView/setCheckboxState";
export const TREE_VIEW_ACTIVATE_METHOD = "ttyx/treeView/activate";

export interface TreeItemCommand {
  id: string;
  title?: unknown;
  arguments?: unknown;
}

export interface TreeItem {
  handle: string;
  parentHandle: string | null;
  label: string;
  description: string | null;
  tooltip: MarkdownText | null;
  command: TreeItemCommand | null;
  contextValue: string | null;
  themeIcon: { id: string; color: string | null } | null;
  collapsibleState: number;
  checkbox: { checked: boolean; tooltip: string | null } | null;
  accessibilityLabel: string | null;
}

export interface TreeViewRecord {
  viewId: string;
  title: string;
  description: string | null;
  showCollapseAll: boolean;
  canSelectMany: boolean;
}

export interface TreeViewError {
  handle: string | null;
  message: string;
}

export interface TreeViews {
  handlers: Record<string, MainThreadHandler>;
  trees: Map<string, TreeViewRecord>;
  getChildren(
    viewId: unknown,
    handles: unknown,
  ): Promise<{ items: TreeItem[]; errors: TreeViewError[] }>;
  setExpanded(
    viewId: unknown,
    handle: unknown,
    expanded: unknown,
  ): Promise<unknown>;
  setSelection(
    viewId: unknown,
    selectedHandles: unknown,
    focusedHandle: unknown,
  ): Promise<unknown>;
  setVisible(viewId: unknown, visible: unknown): Promise<unknown>;
  setCheckboxState(viewId: unknown, updates: unknown): Promise<unknown>;
}

function themeIcon(
  value: unknown,
): { id: string; color: string | null } | null {
  const record = asObject(value);
  if (!record || typeof record.id !== "string") return null;
  const color = asObject(record.color);
  return {
    id: record.id,
    color: typeof color?.id === "string" ? color.id : null,
  };
}

/** The exthost's `ITreeItem`, with the fields the editor renders. */
function treeItem(dto: unknown, parentHandle: string | null): TreeItem | null {
  const record = asObject(dto);
  if (!record) return null;
  if (typeof record.handle !== "string" || record.handle === "") return null;
  const label = record.label;
  const labelRecord = asObject(label);
  const nested = asObject(labelRecord?.label);
  const text =
    typeof label === "string"
      ? label
      : typeof labelRecord?.label === "string"
        ? labelRecord.label
        : typeof nested?.value === "string"
          ? nested.value
          : "";
  const command = asObject(record.command);
  const checkbox = record.checkbox as
    | { isChecked?: unknown; tooltip?: unknown }
    | null
    | undefined;
  const accessibility = asObject(record.accessibilityInformation);
  return {
    handle: record.handle,
    parentHandle:
      typeof record.parentHandle === "string"
        ? record.parentHandle
        : parentHandle,
    label: text,
    description:
      typeof record.description === "string" ? record.description : null,
    tooltip: markdownText(record.tooltip) ?? null,
    // The internal id runs in the exthost as it stands, including the
    // delegating command the converter mints for a command with arguments.
    command:
      command && typeof command.id === "string"
        ? {
            id: command.id,
            title: command.title,
            arguments: command.arguments,
          }
        : null,
    contextValue:
      typeof record.contextValue === "string" ? record.contextValue : null,
    themeIcon: themeIcon(record.themeIcon),
    collapsibleState:
      record.collapsibleState === 1 || record.collapsibleState === 2
        ? record.collapsibleState
        : 0,
    checkbox: checkbox
      ? {
          checked: checkbox.isChecked === true,
          tooltip:
            typeof checkbox.tooltip === "string" ? checkbox.tooltip : null,
        }
      : null,
    accessibilityLabel:
      typeof accessibility?.label === "string" ? accessibility.label : null,
  };
}

export function createTreeViews({
  rpc,
  notify = () => {},
  log = () => {},
  contributedViews = {},
  timeoutMs = 25000,
}: {
  rpc: Rpc;
  notify?: Notifier;
  log?: (message: string) => void;
  contributedViews?: Record<string, string>;
  timeoutMs?: number;
}): TreeViews {
  const trees = new Map<string, TreeViewRecord>();

  const handlers: Record<string, MainThreadHandler> = {
    "MainThreadTreeViews.$registerTreeViewDataProvider": (viewId, options) => {
      if (typeof viewId !== "string" || viewId === "") return undefined;
      const record = asObject(options);
      const tree: TreeViewRecord = {
        viewId,
        title: contributedViews[viewId] ?? viewId,
        description: null,
        showCollapseAll: record?.showCollapseAll === true,
        canSelectMany: record?.canSelectMany === true,
      };
      trees.set(viewId, tree);
      notify(TREE_VIEW_REGISTER_METHOD, tree);
      return undefined;
    },
    "MainThreadTreeViews.$refresh": (viewId) => {
      if (!trees.has(viewId as string)) return undefined;
      notify(TREE_VIEW_REFRESH_METHOD, { viewId });
      return undefined;
    },
    "MainThreadTreeViews.$reveal": () => undefined,
    "MainThreadTreeViews.$setMessage": (viewId, message) => {
      const tree = trees.get(viewId as string);
      if (!tree) return undefined;
      notify(TREE_VIEW_SET_MESSAGE_METHOD, {
        viewId,
        message: markdownText(message)?.markdown ?? "",
      });
      return undefined;
    },
    "MainThreadTreeViews.$setTitle": (viewId, title, description) => {
      const tree = trees.get(viewId as string);
      if (!tree) return undefined;
      if (typeof title === "string") tree.title = title;
      tree.description = typeof description === "string" ? description : null;
      notify(TREE_VIEW_SET_TITLE_METHOD, {
        viewId,
        title: tree.title,
        description: tree.description,
      });
      return undefined;
    },
    "MainThreadTreeViews.$setBadge": (viewId, badge) => {
      const tree = trees.get(viewId as string);
      if (!tree) return undefined;
      const record = asObject(badge);
      notify(TREE_VIEW_SET_BADGE_METHOD, {
        viewId,
        badge:
          record && typeof record.value === "number"
            ? {
                value: record.value,
                tooltip:
                  typeof record.tooltip === "string" ? record.tooltip : null,
              }
            : null,
      });
      return undefined;
    },
    "MainThreadTreeViews.$disposeTree": (viewId) => {
      if (!trees.delete(viewId as string)) return undefined;
      notify(TREE_VIEW_DISPOSE_METHOD, { viewId });
      return undefined;
    },
    "MainThreadTreeViews.$logResolveTreeNodeFailure": (extensionId) => {
      log(
        `VS Code relay: extension ${(extensionId as { value?: unknown } | null)?.value ?? extensionId} failed to resolve a tree node`,
      );
      return undefined;
    },
    "MainThreadTreeViews.$resolveDropFileData": () => undefined,
  };

  return {
    handlers,
    trees,

    /**
     * The items a view shows under `handles` (its roots when omitted), flat,
     * each carrying its parent. A handle whose children failed is reported in
     * `errors` instead.
     */
    async getChildren(viewId, handles) {
      if (!trees.has(viewId as string))
        throw new Error(`the tree view "${viewId}" is not registered`);
      const requested =
        Array.isArray(handles) && handles.length > 0
          ? handles.filter(
              (handle): handle is string => typeof handle === "string",
            )
          : undefined;
      const result = await rpc.call(
        NID.ExtHostTreeViews,
        "$getChildren",
        [viewId, requested],
        { timeoutMs },
      );
      const items: TreeItem[] = [];
      const errors: TreeViewError[] = [];
      for (const entry of Array.isArray(result) ? result : []) {
        if (Array.isArray(entry)) {
          const [index, ...children] = entry;
          const parent = requested ? (requested[index] ?? null) : null;
          for (const child of children) {
            const item = treeItem(child, parent);
            if (item) items.push(item);
          }
          continue;
        }
        const failure = asObject(entry);
        if (failure && typeof failure.message === "string") {
          errors.push({
            handle: requested
              ? (requested[failure.index as number] ?? null)
              : null,
            message: failure.message,
          });
        }
      }
      return { items, errors };
    },

    setExpanded(viewId, handle, expanded) {
      return rpc.call(
        NID.ExtHostTreeViews,
        "$setExpanded",
        [viewId, handle, expanded === true],
        { timeoutMs },
      );
    },

    setSelection(viewId, selectedHandles, focusedHandle) {
      return rpc.call(
        NID.ExtHostTreeViews,
        "$setSelectionAndFocus",
        [
          viewId,
          Array.isArray(selectedHandles) ? selectedHandles : [],
          typeof focusedHandle === "string" ? focusedHandle : undefined,
        ],
        { timeoutMs },
      );
    },

    setVisible(viewId, visible) {
      return rpc.call(
        NID.ExtHostTreeViews,
        "$setVisible",
        [viewId, visible === true],
        { timeoutMs },
      );
    },

    setCheckboxState(viewId, updates) {
      return rpc.call(
        NID.ExtHostTreeViews,
        "$changeCheckboxState",
        [
          viewId,
          (Array.isArray(updates) ? updates : []).map((update) => {
            const record = update as
              | { handle?: unknown; checked?: unknown }
              | null
              | undefined;
            return {
              treeItemHandle: record?.handle,
              newState: record?.checked === true,
            };
          }),
        ],
        { timeoutMs },
      );
    },
  };
}
