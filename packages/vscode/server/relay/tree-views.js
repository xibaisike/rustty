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

import { markdownText } from "./markdown.js";
import { NID } from "./nids.js";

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

function themeIcon(value) {
  if (!value || typeof value.id !== "string") return null;
  return {
    id: value.id,
    color: typeof value.color?.id === "string" ? value.color.id : null,
  };
}

/** The exthost's `ITreeItem`, with the fields the editor renders. */
function treeItem(dto, parentHandle) {
  if (!dto || typeof dto !== "object") return null;
  if (typeof dto.handle !== "string" || dto.handle === "") return null;
  const label = dto.label;
  const text =
    typeof label === "string"
      ? label
      : typeof label?.label === "string"
        ? label.label
        : typeof label?.label?.value === "string"
          ? label.label.value
          : "";
  return {
    handle: dto.handle,
    parentHandle:
      typeof dto.parentHandle === "string" ? dto.parentHandle : parentHandle,
    label: text,
    description: typeof dto.description === "string" ? dto.description : null,
    tooltip: markdownText(dto.tooltip) ?? null,
    // The internal id runs in the exthost as it stands, including the
    // delegating command the converter mints for a command with arguments.
    command:
      dto.command && typeof dto.command.id === "string"
        ? {
            id: dto.command.id,
            title: dto.command.title,
            arguments: dto.command.arguments,
          }
        : null,
    contextValue:
      typeof dto.contextValue === "string" ? dto.contextValue : null,
    themeIcon: themeIcon(dto.themeIcon),
    collapsibleState:
      dto.collapsibleState === 1 || dto.collapsibleState === 2
        ? dto.collapsibleState
        : 0,
    checkbox: dto.checkbox
      ? {
          checked: dto.checkbox.isChecked === true,
          tooltip:
            typeof dto.checkbox.tooltip === "string"
              ? dto.checkbox.tooltip
              : null,
        }
      : null,
    accessibilityLabel:
      typeof dto.accessibilityInformation?.label === "string"
        ? dto.accessibilityInformation.label
        : null,
  };
}

export function createTreeViews({
  rpc,
  notify = () => {},
  log = () => {},
  contributedViews = {},
  timeoutMs = 25000,
}) {
  const trees = new Map();

  const handlers = {
    "MainThreadTreeViews.$registerTreeViewDataProvider": (viewId, options) => {
      if (typeof viewId !== "string" || viewId === "") return undefined;
      const tree = {
        viewId,
        title: contributedViews[viewId] ?? viewId,
        description: null,
        showCollapseAll: options?.showCollapseAll === true,
        canSelectMany: options?.canSelectMany === true,
      };
      trees.set(viewId, tree);
      notify(TREE_VIEW_REGISTER_METHOD, tree);
      return undefined;
    },
    "MainThreadTreeViews.$refresh": (viewId) => {
      if (!trees.has(viewId)) return undefined;
      notify(TREE_VIEW_REFRESH_METHOD, { viewId });
      return undefined;
    },
    "MainThreadTreeViews.$reveal": () => undefined,
    "MainThreadTreeViews.$setMessage": (viewId, message) => {
      const tree = trees.get(viewId);
      if (!tree) return undefined;
      notify(TREE_VIEW_SET_MESSAGE_METHOD, {
        viewId,
        message: markdownText(message)?.markdown ?? "",
      });
      return undefined;
    },
    "MainThreadTreeViews.$setTitle": (viewId, title, description) => {
      const tree = trees.get(viewId);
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
      if (!trees.has(viewId)) return undefined;
      notify(TREE_VIEW_SET_BADGE_METHOD, {
        viewId,
        badge:
          badge && typeof badge.value === "number"
            ? {
                value: badge.value,
                tooltip:
                  typeof badge.tooltip === "string" ? badge.tooltip : null,
              }
            : null,
      });
      return undefined;
    },
    "MainThreadTreeViews.$disposeTree": (viewId) => {
      if (!trees.delete(viewId)) return undefined;
      notify(TREE_VIEW_DISPOSE_METHOD, { viewId });
      return undefined;
    },
    "MainThreadTreeViews.$logResolveTreeNodeFailure": (extensionId) => {
      log(
        `VS Code relay: extension ${extensionId?.value ?? extensionId} failed to resolve a tree node`,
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
      if (!trees.has(viewId))
        throw new Error(`the tree view "${viewId}" is not registered`);
      const requested =
        Array.isArray(handles) && handles.length > 0
          ? handles.filter((handle) => typeof handle === "string")
          : undefined;
      const result = await rpc.call(
        NID.ExtHostTreeViews,
        "$getChildren",
        [viewId, requested],
        { timeoutMs },
      );
      const items = [];
      const errors = [];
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
        if (entry && typeof entry.message === "string") {
          errors.push({
            handle: requested ? (requested[entry.index] ?? null) : null,
            message: entry.message,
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
          (Array.isArray(updates) ? updates : []).map((update) => ({
            treeItemHandle: update?.handle,
            newState: update?.checked === true,
          })),
        ],
        { timeoutMs },
      );
    },
  };
}
