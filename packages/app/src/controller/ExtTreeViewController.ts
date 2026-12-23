import { useMemo, useSyncExternalStore } from "react";
import { lspSessionManager } from "../lsp/lspSessionManager";
import type {
  LspStatusBarCommand,
  LspTreeCheckboxUpdate,
  LspTreeChildren,
} from "../lsp/sessionManager";
import {
  type ExtTreeViewSnapshot,
  extTreeViewModel,
} from "../models/ExtTreeViewModel";

/**
 * Controller — subscribes the app-wide extension tree view model and returns
 * its views plus the bound pulls and reports (ExtStatusBarController style).
 * Every call addresses the session the snapshot currently names, read at call
 * time, so a report never lands on the session the panel was showing before.
 */

export interface ExtTreeViewsApi extends ExtTreeViewSnapshot {
  children: (
    viewId: string,
    handles?: readonly string[],
  ) => Promise<LspTreeChildren>;
  setExpanded: (viewId: string, handle: string, expanded: boolean) => void;
  setSelection: (
    viewId: string,
    selectedHandles: readonly string[],
    focusedHandle: string | null,
  ) => void;
  setVisible: (viewId: string, visible: boolean) => void;
  setCheckbox: (
    viewId: string,
    updates: readonly LspTreeCheckboxUpdate[],
  ) => void;
  activate: (command: LspStatusBarCommand) => void;
}

function address(): { presetId: string; path: string } | null {
  const { presetId, path } = extTreeViewModel.getSnapshot();
  return presetId === null || path === null ? null : { presetId, path };
}

function children(
  viewId: string,
  handles?: readonly string[],
): Promise<LspTreeChildren> {
  const target = address();
  if (target === null)
    return Promise.reject(new Error("No session serves this document"));
  return lspSessionManager.treeChildren(
    target.presetId,
    target.path,
    viewId,
    handles,
  );
}

function setExpanded(viewId: string, handle: string, expanded: boolean): void {
  const target = address();
  if (target === null) return;
  lspSessionManager.setTreeExpanded(
    target.presetId,
    target.path,
    viewId,
    handle,
    expanded,
  );
}

function setSelection(
  viewId: string,
  selectedHandles: readonly string[],
  focusedHandle: string | null,
): void {
  const target = address();
  if (target === null) return;
  lspSessionManager.setTreeSelection(
    target.presetId,
    target.path,
    viewId,
    selectedHandles,
    focusedHandle,
  );
}

function setVisible(viewId: string, visible: boolean): void {
  const target = address();
  if (target === null) return;
  lspSessionManager.setTreeVisible(
    target.presetId,
    target.path,
    viewId,
    visible,
  );
}

function setCheckbox(
  viewId: string,
  updates: readonly LspTreeCheckboxUpdate[],
): void {
  const target = address();
  if (target === null) return;
  lspSessionManager.setTreeCheckbox(
    target.presetId,
    target.path,
    viewId,
    updates,
  );
}

function activate(command: LspStatusBarCommand): void {
  const target = address();
  if (target === null) return;
  lspSessionManager.activateTreeItem(target.presetId, target.path, command);
}

export function useExtTreeViews(): ExtTreeViewsApi {
  const snapshot = useSyncExternalStore(
    extTreeViewModel.subscribe,
    extTreeViewModel.getSnapshot,
    extTreeViewModel.getSnapshot,
  );

  return useMemo(
    () => ({
      ...snapshot,
      children,
      setExpanded,
      setSelection,
      setVisible,
      setCheckbox,
      activate,
    }),
    [snapshot],
  );
}
