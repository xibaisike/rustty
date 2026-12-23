/**
 * Canonical icon set for the ttyd frontend.
 *
 * All UI icons SHALL render through the @ttyx/ui-kit icon sprite via this
 * module — a single typed seam (`IconName` is generated from the sprite), one
 * injection point, and consistent sizing. Consumer-only glyph names are
 * registered in the kit's `scripts/generate-icon-sprite.mjs`
 * (`consumerRegisteredNames`); after adding one here, run
 * `npm run icons:generate` in packages/ui-kit.
 *
 * Decorative illustrations (e.g. WelcomePage terminal art) are NOT icons and
 * remain inline in their respective components.
 */
import { Icon, type IconName } from "@ttyx/ui-kit";

type IconProps = { size?: number; className?: string };

function glyph(name: IconName, defaultSize: number) {
  return function Glyph({ size = defaultSize, className }: IconProps = {}) {
    return <Icon name={name} width={size} height={size} className={className} />;
  };
}

/** Sessions panel icon for the Activity Bar (24×24 default). */
export const SessionsIcon = glyph("file-list-3", 24);

/** Projects panel icon for the left rail (24×24 default). */
export const ProjectsIcon = glyph("folder-2", 24);

/** Content-driven rail icons for the multi-instance surfaces (stage 3). */
export const TerminalSurfaceIcon = glyph("terminal-box", 24);
export const EditorSurfaceIcon = glyph("file-edit", 24);
export const DiffSurfaceIcon = glyph("swap-box", 24);
/** Agent notebook surface (add-agent-notebook-mvp): the sprite has no
 * book/notebook glyph and the kit sprite is generated out of scope, so the
 * conversation glyph stands in. */
export const NotebookSurfaceIcon = glyph("chat-3", 24);

/** Navigator marker for session-start events. */
export const SessionStartIcon = glyph("user", 14);

/** Navigator marker for user-prompt-submit events. */
export const UserPromptIcon = glyph("chat-3", 14);

/** Filesystem explorer panel icon for the Activity Bar (24×24 default). */
export const FileExplorerIcon = glyph("node-tree", 24);

/** Filename search panel icon for the Activity Bar (24×24 default). */
export const FileSearchIcon = glyph("search", 24);

export const GitIcon = glyph("git-branch", 24);

/** Tag rows and commit markers in the Git panel's history tree (14×14). */
export const TagIcon = glyph("price-tag-3", 14);
export const CommitMarkerIcon = glyph("git-commit", 14);

/** Configure control at the context rail's foot (18×18). */
export const RailConfigureIcon = glyph("equalizer-2", 18);

/** Drag handle on the rail surfaces dialog rows (16×16). */
export const DragHandleIcon = glyph("draggable", 16);

/** Info panel icon for the Activity Bar (24×24 default). */
export const InfoIcon = glyph("information", 24);

export const MoonIcon = glyph("moon", 20);

/** Settings dialog control for the Activity Bar (20×20 default). */
export const SettingsIcon = glyph("settings", 20);

export const SunIcon = glyph("sun", 20);

/** Snapshot capture action (Info panel Snapshots section). */
export const SnapshotCreateIcon = glyph("camera", 14);

/** Snapshot download action. */
export const SnapshotDownloadIcon = glyph("download-2", 14);

/** Snapshot rename action. */
export const SnapshotRenameIcon = glyph("pencil", 14);

/** Snapshot delete action. */
export const SnapshotDeleteIcon = glyph("delete-bin-6", 14);

/** Snapshot open-in-new-tab action. */
export const SnapshotOpenIcon = glyph("external-link", 14);

/** Add/create affordance. */
export const PlusIcon = glyph("add", 14);

/** Inline warning/error marker (tree and form errors). */
export const WarningIcon = glyph("error-warning", 13);

/** Directory collapsed state / disclosure affordances. */
export const ChevronRightIcon = glyph("arrow-right-s", 13);

/** Directory expanded state / disclosure affordances. */
export const ChevronDownIcon = glyph("arrow-down-s", 13);

/** Closed directory row. */
export const FolderIcon = glyph("folder-2", 14);

/** Open directory row. */
export const FolderOpenIcon = glyph("folder-open", 14);

/** Regular file row. */
export const FileIcon = glyph("file-2", 14);

/** File download action. */
export const DownloadIcon = glyph("download-2", 13);

/** Manual refresh action. */
export const RefreshIcon = glyph("restart", 14);

/** File upload action. */
export const UploadIcon = glyph("upload-2", 14);

/** Save action (e.g. stash changes). */
export const SaveIcon = glyph("save", 13);

/** Git action menus (branch / stash / changes rows). */
export const SwitchBranchIcon = glyph("git-branch", 13);

/** Git "pull" menu item. */
export const PullIcon = glyph("download-2", 13);

/** Git "push" menu item. */
export const PushIcon = glyph("upload-2", 13);

/** Overflow menu trigger (the changes header's "…"). */
export const MoreIcon = glyph("more", 13);

/** Stage-all action (changes header and menu). */
export const StageIcon = glyph("add", 13);

/** Discard-all action (changes header and menu): destructive. */
export const DiscardIcon = glyph("arrow-go-back", 13);

/** Stash (archive) action glyph. */
export const StashIcon = glyph("archive", 13);

/** Apply-stash menu item. */
export const StashApplyIcon = glyph("check", 13);

/** Pop-stash menu item. */
export const StashPopIcon = glyph("inbox-unarchive", 13);

/** Expand-all menu item (history/stash accordions). */
export const ExpandAllIcon = glyph("fullscreen", 13);

/** Collapse-all menu item. */
export const CollapseAllIcon = glyph("fullscreen-exit", 13);

/** Rename menu item (branch/stash). */
export const RenameIcon = glyph("pencil", 13);

/** Delete menu item (branch): destructive. */
export const DeleteIcon = glyph("delete-bin-6", 13);

/** Flat-list view toggle. */
export const ListIcon = glyph("file-list-3", 14);

/** Tree view toggle. */
export const TreeIcon = glyph("node-tree", 14);

/** Inline rows (unified) diff layout toggle. */
export const RowsIcon = glyph("layout-row", 14);

/** Side-by-side (split) diff layout toggle. */
export const ColumnsIcon = glyph("layout-column", 14);

/** Zone frame expand control (add-surface-zone-layout). */
export const ZoneExpandIcon = glyph("fullscreen", 14);

/** Zone frame collapse-from-expanded control. */
export const ZoneCollapseIcon = glyph("fullscreen-exit", 14);

/** Zone frame close control. */
export const ZoneCloseIcon = glyph("close", 14);

/** Move-to-left-zone context menu item. */
export const ZoneLeftIcon = glyph("layout-left", 16);

/** Move-to-bottom-zone context menu item. */
export const ZoneBottomIcon = glyph("layout-bottom", 16);

/** Move-to-right-zone context menu item. */
export const ZoneRightIcon = glyph("layout-right", 16);

/** Session sidebar toggle in the persistent control cluster (port-left-sidebar). */
export const SidebarToggleIcon = glyph("layout-left", 18);
