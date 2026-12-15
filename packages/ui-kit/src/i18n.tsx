// Kit-level i18n seam (openspec/changes/add-ui-kit/design.md, decision 3).
// The upstream components pull strings from @/lib/i18n; the kit instead
// exposes English defaults overridable through this provider, plus an
// explicit text direction the direction-aware utilities key off
// (:root[dir="rtl"] in styles). Hooks work with or without the provider.
import { createContext, type ReactNode, useContext, useMemo } from "react";

export type UiKitDirection = "ltr" | "rtl";

export interface UiKitErrorBoundaryStrings {
  unknownError: string;
  title: string;
  description: string;
  detailsSummary: string;
  componentStackLabel: string;
  tryAgain: string;
  copied: string;
  copy: string;
}

export interface UiKitFileViewStrings {
  /** Accessible name for the tree region. */
  treeLabel: string;
  /** Row a11y verbs for a directory's expander. */
  expand: string;
  collapse: string;
  /** A directory whose children are in flight. */
  loading: string;
  /** Workspace root crumb in the path header. */
  root: string;
  /** Label for the row's overflow trigger. */
  moreActions: string;
  refresh: string;
  retry: string;
  emptyTitle: string;
  emptyDescription: string;
  loadingTitle: string;
  errorTitle: string;
  errorDescription: string;
  /** Status words behind the letters a row marks. */
  status: { added: string; deleted: string; modified: string };
  /** Words for a directory's rollup counts. */
  badge: { modified: string; added: string };
  /** The inline editing row's copy. */
  editRow: {
    /** Accessible name of the editing input. */
    label: string;
    /** Announced hint for the row's commit/cancel affordances. */
    hint: string;
  };
}

export interface UiKitTabsStrings {
  /** Edge control that scrolls the bar back toward its start edge. */
  scrollBack: string;
  /** Edge control that scrolls the bar forward toward its end edge. */
  scrollForward: string;
  /** Accessible name of the tab row when none is given. */
  listLabel: string;
}

export interface UiKitEditorStrings {
  /** Shown while the monaco runtime finishes loading. */
  loading: string;
  /** The monaco static artifact could not be fetched or parsed. */
  errorTitle: string;
  errorDescription: string;
  /** Workspace root crumb in the editor header's path. */
  root: string;
  /** Accessible name of the header's breadcrumb region. */
  breadcrumbLabel: string;
  /** Accessible name of the header's action strip. */
  actionsLabel: string;
  /** Accessible name of the unsaved-changes marker by the file name. */
  unsaved: string;
  /** Breadcrumb dropdown row while a folder's siblings are being loaded. */
  breadcrumbLoading: string;
  /** Breadcrumb dropdown row when the level has no entries. */
  breadcrumbEmpty: string;
  /** Name of the header's built-in split-editor action. */
  splitAction: string;
  /** Name of the header's built-in copy-path action. */
  copyPathAction: string;
  /** Shown and announced once the path reaches the clipboard. */
  copyPathCopied: string;
  /** Shown and announced when the clipboard refuses the write. */
  copyPathFailed: string;
  /** Name of the header's built-in save action. */
  saveAction: string;
}

export interface UiKitGitViewStrings {
  /** Change group headings. */
  staged: string;
  unstaged: string;
  untracked: string;
  /** The three change mutations. */
  stage: string;
  unstage: string;
  discard: string;
  commit: string;
  commitMessage: string;
  commitPlaceholder: string;
  /** Region names for assistive technology. */
  changesLabel: string;
  diffLabel: string;
  repositoryLabel: string;
  branchLabel: string;
  ahead: string;
  behind: string;
  noChangesTitle: string;
  noChangesDescription: string;
  /** Why the commit action is disabled when nothing is staged. */
  noChangesCommitReason: string;
  noRepositoryTitle: string;
  noRepositoryDescription: string;
  noRepositoryAction: string;
  errorTitle: string;
  errorDescription: string;
  retryAction: string;
  /** Sentences behind the status letters a change row marks. */
  change: {
    modified: string;
    new: string;
    deleted: string;
    renamed: string;
    copied: string;
    conflicted: string;
    untracked: string;
  };
}

export interface UiKitDockStrings {
  /** Zone frame header actions. */
  expandPanel: string;
  collapsePanel: string;
  closePanel: string;
  /** The docked header's action that pops the zone out into a floating card. */
  floatPanel: string;
  /** The floating header's action that docks the card into the center zone. */
  embedPanel: string;
  /** The floating variant's window controls. */
  minimizePanel: string;
  maximizePanel: string;
  restorePanel: string;
  renamePanel: string;
  /** The names a minimized docked zone's pill carries, one per zone. */
  zoneLeft: string;
  zoneRight: string;
  zoneBottom: string;
  /** The zone resize handle's accessible name. */
  resizePanel: string;
  /** The bottom bar that lists minimized floating zones. */
  minimizedPanels: string;
  /** The shell's bottom status strip. */
  statusBarLabel: string;
  /** The state words a status item's tone folds into its accessible name. */
  statusBarTone: {
    neutral: string;
    success: string;
    warning: string;
    danger: string;
  };
  /** The region name of the rail icon strip. */
  railLabel: string;
  /** The rail context-menu zone moves. */
  moveToLeftZone: string;
  moveToBottomZone: string;
  moveToRightZone: string;
  /** The host-tab context-menu move to the center. */
  moveToCenter: string;
  /** The host-tab context-menu move to the floating zone. */
  moveToFloatZone: string;
  /** The hover preview card's close action. */
  closePreview: string;
  /** The drop targets shown while a surface is dragged. */
  dropTargetLeft: string;
  dropTargetBottom: string;
  dropTargetRight: string;
  dropTargetCenter: string;
  dropTargetFloat: string;
  /** The narrow-viewport hamburger that opens the shell drawer. */
  toggleShellDrawer: string;
  /** The persistent sidebar toggle. */
  toggleSidebar: string;
  /** The sidebar toggle's tooltip, including the keystroke. */
  toggleSidebarHint: string;
  /** The session sidebar region's accessible name. */
  sidebarLabel: string;
  /** The session sidebar resize handle's accessible name. */
  resizeSidebar: string;
  /** The rail foot's new-terminal action. */
  newTerminal: string;
  /** The rail foot's settings action. */
  settings: string;
  /** The rail foot's theme toggles. */
  switchToLightTheme: string;
  switchToDarkTheme: string;
}

export interface UiKitEmptyStateStrings {
  /** Copy for the idle mode shown before any query has been run. */
  idleTitle: string;
  idleDescription: string;
  /** Copy for the empty mode shown after a query returns no results. */
  emptyTitle: string;
  emptyDescription: string;
}

export interface UiKitOutputStrings {
  /** Accessible name of the channel strip. */
  channelsLabel: string;
  /** Accessible name of the content region while no channel is active. */
  contentLabel: string;
  /** The action that empties the active channel. */
  clear: string;
  /** The toggle that wraps long lines. */
  wrap: string;
  /** Shown while no channel exists. */
  noChannelsTitle: string;
  noChannelsDescription: string;
  /** Shown while the active channel has written nothing yet. */
  emptyTitle: string;
  emptyDescription: string;
}

export interface UiKitStrings {
  /** Dialog and overlay close button label. */
  close: string;
  /** Confirmation dialog cancel/confirm labels. */
  cancel: string;
  confirm: string;
  /** Number input stepper a11y labels. */
  increase: string;
  decrease: string;
  /** Textarea resize handle a11y label. */
  resizeHandle: string;
  /** Sash between a sectioned panel's sections a11y label. */
  resizeSection: string;
  /** The sectioned panel's "…" trigger that shows and hides its views. */
  showViews: string;
  /** Command palette states. */
  noResults: string;
  searching: string;
  /** Clear (a selection or a field). */
  clear: string;
  /** The tab bar's overflow controls. */
  tabs: UiKitTabsStrings;
  /** The error boundary's own panel copy. */
  errorBoundary: UiKitErrorBoundaryStrings;
  /** The file surface's copy. */
  fileView: UiKitFileViewStrings;
  /** The git surface's copy. */
  gitView: UiKitGitViewStrings;
  /** The monaco editor surface's own chrome. */
  editor: UiKitEditorStrings;
  /** The dock chrome's copy. */
  dock: UiKitDockStrings;
  /** The empty-state surface's idle/empty placeholder copy. */
  emptyState: UiKitEmptyStateStrings;
  /** The output panel's copy. */
  output: UiKitOutputStrings;
}

export const DEFAULT_STRINGS: UiKitStrings = {
  close: "Close",
  cancel: "Cancel",
  confirm: "Confirm",
  increase: "Increase value",
  decrease: "Decrease value",
  resizeHandle: "Resize textarea",
  resizeSection: "Resize section",
  showViews: "Show or hide views",
  noResults: "No results found.",
  searching: "Searching…",
  clear: "Clear",
  tabs: {
    scrollBack: "Scroll tabs back",
    scrollForward: "Scroll tabs forward",
    listLabel: "Tabs",
  },
  errorBoundary: {
    unknownError: "Unknown error",
    title: "Something went wrong",
    description:
      "The application encountered an unexpected error. This has been logged for debugging.",
    detailsSummary: "Error details",
    componentStackLabel: "Component stack:",
    tryAgain: "Try again",
    copied: "Copied",
    copy: "Copy",
  },
  fileView: {
    treeLabel: "Files",
    expand: "Expand",
    collapse: "Collapse",
    loading: "Loading…",
    root: "Workspace",
    moreActions: "More actions",
    refresh: "Refresh",
    retry: "Retry",
    emptyTitle: "Nothing here",
    emptyDescription: "This folder has no files.",
    loadingTitle: "Reading files…",
    errorTitle: "Files could not be read",
    errorDescription: "The workspace did not answer. Try again.",
    status: { added: "Added", deleted: "Deleted", modified: "Modified" },
    badge: { modified: "modified", added: "added" },
    editRow: {
      label: "Edit name",
      hint: "Press Enter to save, Escape to cancel.",
    },
  },
  gitView: {
    staged: "Staged",
    unstaged: "Unstaged",
    untracked: "Untracked",
    stage: "Stage",
    unstage: "Unstage",
    discard: "Discard",
    commit: "Commit",
    commitMessage: "Commit message",
    commitPlaceholder: "Describe this change",
    changesLabel: "Changes",
    diffLabel: "Diff",
    repositoryLabel: "Repository",
    branchLabel: "Branch",
    ahead: "ahead",
    behind: "behind",
    noChangesTitle: "Working tree clean",
    noChangesDescription: "Nothing is modified, staged, or untracked.",
    noChangesCommitReason: "Stage a change to commit",
    noRepositoryTitle: "Not a repository",
    noRepositoryDescription: "This directory has no Git repository yet.",
    noRepositoryAction: "Initialize a repository",
    errorTitle: "Repository could not be read",
    errorDescription: "Git did not answer. Try again.",
    retryAction: "Try again",
    change: {
      modified: "Modified",
      new: "New file",
      deleted: "Deleted",
      renamed: "Renamed",
      copied: "Copied",
      conflicted: "Conflicted",
      untracked: "Untracked",
    },
  },
  editor: {
    loading: "Loading editor…",
    errorTitle: "The editor could not be loaded",
    errorDescription:
      "The editor runtime did not answer. Check the network and refresh, or rebuild the editor assets.",
    root: "workspace",
    breadcrumbLabel: "File path",
    actionsLabel: "Editor actions",
    unsaved: "Unsaved changes",
    breadcrumbLoading: "Loading…",
    breadcrumbEmpty: "Empty folder",
    splitAction: "Split editor",
    copyPathAction: "Copy file path",
    copyPathCopied: "Path copied",
    copyPathFailed: "Could not copy path",
    saveAction: "Save",
  },
  dock: {
    expandPanel: "Expand panel",
    collapsePanel: "Collapse panel",
    closePanel: "Close panel",
    floatPanel: "Float panel",
    embedPanel: "Embed in center",
    minimizePanel: "Minimize panel",
    maximizePanel: "Maximize panel",
    restorePanel: "Restore panel",
    renamePanel: "Rename panel",
    zoneLeft: "Left",
    zoneRight: "Right",
    zoneBottom: "Bottom",
    resizePanel: "Resize panel",
    minimizedPanels: "Minimized panels",
    statusBarLabel: "Status bar",
    statusBarTone: {
      neutral: "Normal",
      success: "OK",
      warning: "Warning",
      danger: "Error",
    },
    railLabel: "Panel surfaces",
    moveToLeftZone: "Move to left zone",
    moveToBottomZone: "Move to bottom zone",
    moveToRightZone: "Move to right zone",
    moveToCenter: "Move to center",
    moveToFloatZone: "Move to floating zone",
    closePreview: "Close preview",
    dropTargetLeft: "Left zone",
    dropTargetBottom: "Bottom zone",
    dropTargetRight: "Right zone",
    dropTargetCenter: "Center",
    dropTargetFloat: "Floating zone",
    toggleShellDrawer: "Toggle sidebar",
    toggleSidebar: "Toggle session sidebar",
    toggleSidebarHint: "Toggle session sidebar (Ctrl/Cmd+B)",
    sidebarLabel: "Session sidebar",
    resizeSidebar: "Resize session sidebar",
    newTerminal: "New terminal",
    settings: "Settings",
    switchToLightTheme: "Switch to light theme",
    switchToDarkTheme: "Switch to dark theme",
  },
  emptyState: {
    idleTitle: "Type a query to search",
    idleDescription: "Results appear here once you search.",
    emptyTitle: "No results",
    emptyDescription: "Nothing matches your search.",
  },
  output: {
    channelsLabel: "Output channels",
    contentLabel: "Output",
    clear: "Clear output",
    wrap: "Wrap lines",
    noChannelsTitle: "No output channels",
    noChannelsDescription: "Output an extension writes appears here.",
    emptyTitle: "Nothing written yet",
    emptyDescription: "This channel has no output.",
  },
};

export interface UiKitContextValue {
  strings: UiKitStrings;
  direction: UiKitDirection;
  alwaysShowScrollbars: boolean;
}

const UiKitContext = createContext<UiKitContextValue>({
  strings: DEFAULT_STRINGS,
  direction: "ltr",
  alwaysShowScrollbars: false,
});

/** Overrides for every kit string, with the grouped panels partial too. A group's
 * nested record (`status`, `change`) is replaced whole, not merged key by key. */
export type UiKitStringOverrides = Partial<
  Omit<
    UiKitStrings,
    | "tabs"
    | "errorBoundary"
    | "fileView"
    | "gitView"
    | "editor"
    | "dock"
    | "emptyState"
    | "output"
  >
> & {
  tabs?: Partial<UiKitTabsStrings>;
  errorBoundary?: Partial<UiKitErrorBoundaryStrings>;
  fileView?: Partial<UiKitFileViewStrings>;
  gitView?: Partial<UiKitGitViewStrings>;
  editor?: Partial<UiKitEditorStrings>;
  dock?: Partial<UiKitDockStrings>;
  emptyState?: Partial<UiKitEmptyStateStrings>;
  output?: Partial<UiKitOutputStrings>;
};

export interface UiKitProviderProps {
  /** Partial overrides merged over the English defaults. */
  strings?: UiKitStringOverrides;
  /** Text direction; consumers also set dir="rtl" on the root element so the
   * direction-aware CSS utilities flip. */
  direction?: UiKitDirection;
  /** App-wide scrollbar preference fed to `OverlayScrollbar`: thumbs stay
   * visible instead of fading after activity. A per-component `alwaysVisible`
   * prop overrides this. */
  alwaysShowScrollbars?: boolean;
  children?: ReactNode;
}

export function UiKitProvider({
  strings,
  direction,
  alwaysShowScrollbars,
  children,
}: UiKitProviderProps) {
  const value = useMemo<UiKitContextValue>(
    () => ({
      strings: {
        ...DEFAULT_STRINGS,
        ...strings,
        // The grouped panels override per key, like the rest.
        tabs: { ...DEFAULT_STRINGS.tabs, ...strings?.tabs },
        errorBoundary: {
          ...DEFAULT_STRINGS.errorBoundary,
          ...strings?.errorBoundary,
        },
        fileView: { ...DEFAULT_STRINGS.fileView, ...strings?.fileView },
        gitView: { ...DEFAULT_STRINGS.gitView, ...strings?.gitView },
        editor: { ...DEFAULT_STRINGS.editor, ...strings?.editor },
        dock: { ...DEFAULT_STRINGS.dock, ...strings?.dock },
        emptyState: { ...DEFAULT_STRINGS.emptyState, ...strings?.emptyState },
        output: { ...DEFAULT_STRINGS.output, ...strings?.output },
      },
      direction: direction ?? "ltr",
      alwaysShowScrollbars: alwaysShowScrollbars ?? false,
    }),
    [strings, direction, alwaysShowScrollbars],
  );
  return (
    <UiKitContext.Provider value={value}>{children}</UiKitContext.Provider>
  );
}

/** Resolved kit strings (English defaults when no provider is present). */
export function useUiKitStrings(): UiKitStrings {
  return useContext(UiKitContext).strings;
}

/** The configured text direction ("ltr" when no provider is present). */
export function useUiKitDirection(): UiKitDirection {
  return useContext(UiKitContext).direction;
}

/** True when the kit is configured right-to-left. */
export function useIsRightToLeft(): boolean {
  return useUiKitDirection() === "rtl";
}

/** The app-wide scrollbar preference (false when no provider is present). */
export function useUiKitAlwaysShowScrollbars(): boolean {
  return useContext(UiKitContext).alwaysShowScrollbars;
}

/**
 * Whether an element lays out right to left: the nearest explicit `dir`
 * decides (the document root carries the UI direction). Read from the
 * attribute because `matches(':dir(rtl)')` throws on WebKit before 16.4 —
 * and because imperative code outside React (the overlay scrollbar's
 * geometry) cannot reach the provider's hook.
 * Inlined from: openchamber/packages/ui/src/lib/i18n/runtime.ts @ 2b94db847
 */
export function isRightToLeft(element: Element): boolean {
  return (
    element.closest('[dir="rtl"], [dir="ltr"]')?.getAttribute("dir") === "rtl"
  );
}
