// @ttyx/ui-kit public entry (change add-ui-kit, task 4.11).
// Everything a consumer may import from "@ttyx/ui-kit": the provider seam, the
// class merge helper, the icon system, the primitives, and the style entry
// pointer. Surface exemplars are appended below as section 5 lands.
//
// Internal kit files (dropdown-menu styles, navigation helper, scroll-shadow
// hook) are deliberately not re-exported; consumers style through the
// primitives and the shared trigger variants.

// Re-exported so a consumer never has to depend on `sonner` directly.
export { toast } from "sonner";
// Primitives
export { Button, buttonVariants } from "./components/button";
export { Card, CardContent, CardHeader, CardTitle } from "./components/card";
export { Checkbox } from "./components/checkbox";
export {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "./components/collapsible";
export {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "./components/command";
export { useConfirmDialog } from "./components/confirm-dialog";
export {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "./components/context-menu";
export {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./components/dialog";
export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  type SuspendShortcuts,
} from "./components/dropdown-menu";
export { dropdownTriggerVariants } from "./components/dropdown-trigger";
export { ErrorBoundary } from "./components/error-boundary";
export {
  Form,
  FormActions,
  FormField,
  type FormFieldProps,
  FormMessage,
  type FormMessageProps,
  type FormProps,
  useFormField,
} from "./components/form";
export { Input } from "./components/input";
export { NumberInput } from "./components/number-input";
export { OverlayScrollbar } from "./components/OverlayScrollbar";
export { Radio } from "./components/radio";
export { ScrollableOverlay } from "./components/ScrollableOverlay";
export { ScrollShadow } from "./components/ScrollShadow";
export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./components/select";
export { Skeleton } from "./components/skeleton";
export { Slot } from "./components/slot";
export { Toaster } from "./components/sonner";
export { Switch } from "./components/switch";
export {
  Tab,
  type TabProps,
  Tabs,
  type TabsOverflow,
  type TabsProps,
  type TabsVariant,
  tabsTriggerVariants,
} from "./components/tabs";
export { Textarea } from "./components/textarea";
export {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./components/tooltip";
export type {
  ScrollShadowOrientation,
  ScrollShadowVisibility,
} from "./components/useScrollShadow";
export {
  DEFAULT_STRINGS,
  isRightToLeft,
  type UiKitContextValue,
  type UiKitDirection,
  type UiKitErrorBoundaryStrings,
  UiKitProvider,
  type UiKitProviderProps,
  type UiKitStringOverrides,
  type UiKitStrings,
  useIsRightToLeft,
  useUiKitAlwaysShowScrollbars,
  useUiKitDirection,
  useUiKitStrings,
} from "./i18n";
// Icons
export { Icon, type IconProps } from "./icon/Icon";
export type { IconName } from "./icon/icons";
export {
  type ProductIconGlyph,
  ProductIconProvider,
  type ProductIconResolver,
} from "./icon/productIcons";
export { iconSpriteData } from "./icon/sprite";
// Device seam (read by NumberInput; exported for responsive consumers)
export {
  type DeviceInfo,
  type DeviceType,
  getDeviceInfo,
  useDeviceInfo,
} from "./lib/device";
// Layout-animation coordinator (change extract-dock-layout-into-ui-kit): the
// sidebar and zone chrome pass a duration and defer measuring work until the
// animation settles.
export {
  beginLayoutAnimation,
  cancelWhenLayoutSettled,
  isLayoutAnimating,
  LAYOUT_ANIMATION_EASING,
  LAYOUT_ANIMATION_MS,
  onLayoutAnimationStart,
  prefersReducedMotion,
  runWhenLayoutSettled,
} from "./lib/layout-animation";
// Foundations
export { cn } from "./lib/utils";
// Surface exemplars
export {
  CommandPalette,
  type CommandPaletteEntry,
  type CommandPaletteEntryKind,
  type CommandPaletteProps,
} from "./surfaces/command-palette";
export {
  DockContextRail,
  DockContextRailItem,
  type DockContextRailItemProps,
  type DockContextRailProps,
  type DockRailItemDescriptor,
  type DockRailMoveDestination,
} from "./surfaces/dock/dock-context-rail";
export {
  DockFloatingBar,
  type DockFloatingBarItem,
  type DockFloatingBarProps,
} from "./surfaces/dock/dock-floating-bar";
export {
  DockFloatingZoneFrame,
  type DockFloatingZoneFrameProps,
} from "./surfaces/dock/dock-floating-zone-frame";
export {
  DockOutput,
  type DockOutputChannel,
  type DockOutputProps,
} from "./surfaces/dock/dock-output";
export {
  isHeldOpen,
  isPortalledPopup,
  POPUP_SELECTOR,
} from "./surfaces/dock/dock-peek-guards";
export {
  DockRailActions,
  type DockRailActionsProps,
} from "./surfaces/dock/dock-rail-actions";
export {
  DockRailPeek,
  type DockRailPeekProps,
} from "./surfaces/dock/dock-rail-peek";
export {
  DockShell,
  type DockShellNarrowOverlay,
  type DockShellProps,
} from "./surfaces/dock/dock-shell";
export {
  type DockShellChord,
  type DockShellChordSet,
  type DockShellKeyboardIntents,
  type DockShellKeyboardOptions,
  useDockShellKeyboard,
} from "./surfaces/dock/dock-shell-keyboard";
export {
  clampDockSidebarWidth,
  DOCK_SIDEBAR_DEFAULT_WIDTH,
  DOCK_SIDEBAR_MAX_WIDTH,
  DOCK_SIDEBAR_MIN_WIDTH,
  DockSidebar,
  type DockSidebarProps,
} from "./surfaces/dock/dock-sidebar";
export {
  type DockSidebarPeek,
  type DockSidebarPeekState,
  useDockSidebarPeek,
} from "./surfaces/dock/dock-sidebar-peek";
export {
  DockSidebarToggle,
  type DockSidebarTogglePeekHandlers,
  type DockSidebarToggleProps,
} from "./surfaces/dock/dock-sidebar-toggle";
export {
  DockStatusBar,
  type DockStatusBarItem,
  type DockStatusBarProps,
  type DockStatusBarTone,
} from "./surfaces/dock/dock-status-bar";
export {
  type DockTab,
  type DockTabDragBounds,
  DockTabs,
  type DockTabsProps,
} from "./surfaces/dock/dock-tabs";
export {
  DockZoneDropOverlay,
  type DockZoneDropOverlayProps,
} from "./surfaces/dock/dock-zone-drop-overlay";
export {
  DOCK_ZONE_FIT_WORK_AREA_MIN_WIDTH,
  type DockZoneFitInput,
  type DockZoneFitPlan,
  planDockZoneFit,
} from "./surfaces/dock/dock-zone-fit";
export {
  DockZoneFitArbiter,
  type DockZoneFitArbiterProps,
} from "./surfaces/dock/dock-zone-fit-arbiter";
// Dock surface (change extract-dock-layout-into-ui-kit): the zone frames and
// rail chrome a dock layout composes from controlled props.
export {
  closeDockZoneOnEscape,
  type DockFloatingRect,
  DockZoneFrame,
  type DockZoneFrameProps,
  type DockZoneFrameVariant,
  ZONE_DEFAULT_HEIGHT,
  ZONE_DEFAULT_WIDTH,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "./surfaces/dock/dock-zone-frame";
export {
  DOCK_DROP_HOSTS,
  DOCK_DROP_TARGETS,
  DOCK_ZONES,
  type DockDropHost,
  type DockDropTarget,
  type DockDropTargetRect,
  type DockFloatDropTarget,
  type DockRailDropTarget,
  type DockZone,
  type DockZoneFitSnapshot,
} from "./surfaces/dock/types";
export {
  EmptyState,
  type EmptyStateProps,
  type EmptyStateState,
} from "./surfaces/empty-state";
export { FileTree, type FileTreeProps } from "./surfaces/file-view/file-tree";
export {
  FileTreeOverflowMenu,
  type FileTreeOverflowMenuProps,
  FileTreeRowMenu,
  type FileTreeRowMenuProps,
} from "./surfaces/file-view/file-tree-menu";
export {
  FILE_TREE_BASE_PADDING_PX,
  FILE_TREE_INDENT_PX,
  type FileTreeGitStatus,
  fileTreeRowPaddingLeft,
  fileTreeRowStateClassName,
} from "./surfaces/file-view/file-tree-row";
export {
  FileTreeEditRow,
  type FileTreeEditRowProps,
  FileTreeRow,
  type FileTreeRowProps,
} from "./surfaces/file-view/file-tree-row-parts";
export type { StatusFile as FileTreeStatusFile } from "./surfaces/file-view/file-tree-status";
export {
  areDirectoryNodesEqual,
  buildFileTreeStatusIndex,
} from "./surfaces/file-view/file-tree-status";
// File surface (change add-file-git-surfaces)
export { FileView, type FileViewProps } from "./surfaces/file-view/file-view";
export {
  FilePathHeader,
  type FilePathHeaderProps,
} from "./surfaces/file-view/path-header";
export type {
  FileNode,
  FileStatusFlag,
  FileTreeEditing,
  FileTreeRowAction,
  FileTreeRowActions,
  FileTreeRowIconRenderer,
  FileViewState,
  FolderStatusBadge,
} from "./surfaces/file-view/types";
export {
  describeChange,
  hasStatusColumns,
  hasUncommittedTrackedChanges,
  isConflictedStatusFile,
  type StatusFile as GitStatusFile,
} from "./surfaces/git-view/change-status";
export {
  buildChangesTree,
  type ChangesTreeDirectoryNode,
  compactDirectory,
  type FlattenedTreeRow,
  flattenChangesTree,
  TREE_INDENT_PX,
} from "./surfaces/git-view/changes-tree";
export {
  actionsForChangeStates,
  GitChangeRow,
  type GitChangeRowProps,
} from "./surfaces/git-view/git-change-row";
export {
  GitChangesPanel,
  type GitChangesPanelProps,
} from "./surfaces/git-view/git-changes-panel";
export {
  GitCommitBox,
  type GitCommitBoxProps,
} from "./surfaces/git-view/git-commit-box";
export {
  GitCleanState,
  type GitCleanStateProps,
  GitDiscoveryErrorState,
  type GitDiscoveryErrorStateProps,
  GitNoRepositoryState,
  type GitNoRepositoryStateProps,
} from "./surfaces/git-view/git-states";
// Git surface (change add-file-git-surfaces)
export { GitView, type GitViewProps } from "./surfaces/git-view/git-view";
export type {
  ChangeDescriptor,
  CommitState,
  GitChange,
  GitChangeAction,
  GitChangeDescriptionKey,
  GitChangeIntent,
  GitChangeRowAction,
  GitChangeState,
  GitChangesRowIconRenderer,
  GitChangesRowIconTarget,
  RepositoryState,
} from "./surfaces/git-view/types";
export {
  HoverActionRow,
  type HoverActionRowProps,
} from "./surfaces/hover-action-row";
export {
  PanelChrome,
  type PanelChromeProps,
  Toolbar,
  type ToolbarProps,
} from "./surfaces/panel-chrome";
export {
  SectionedPanel,
  type SectionedPanelProps,
  SectionedPanelSection,
  type SectionedPanelSectionProps,
} from "./surfaces/sectioned-panel";
