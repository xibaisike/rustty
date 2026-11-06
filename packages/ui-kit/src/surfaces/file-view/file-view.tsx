// derived from: openchamber/packages/ui/src/components/views/FilesView.tsx @ 2b94db847
// The file surface: path header, quiet toolbar, tree region and a content
// region that belongs to whoever injected the pane. Upstream's editor state,
// search, preview modes, watchers and virtualization all stay in the app that
// owns them; this is the chrome and the list, built from the kit's own
// primitives.
import * as React from "react";

import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";
import { Toolbar } from "../panel-chrome";
import { FileTree } from "./file-tree";
import { FilePathHeader } from "./path-header";
import type { FileNode, FileTreeRowActions, FileViewState } from "./types";

export interface FileViewProps extends Omit<React.ComponentProps<"section">, "title" | "onSelect" | "onToggle"> {
  /** Top-level workspace nodes. */
  nodes: readonly FileNode[];
  expandedPaths?: readonly string[];
  selectedPath?: string | null;
  pendingPaths?: readonly string[];
  /** Tree state: ready, loading, or a failure the region renders. */
  state?: FileViewState;
  /** Located path shown in the header. Defaults to the selected node. */
  path?: string;
  /** Locations the header tells the shown path apart from. */
  candidates?: readonly string[];
  /** The tree rides beside the content unless the caller hides it. */
  showTree?: boolean;
  /** Width of the tree region; the content region takes the rest. */
  treeWidth?: number | string;
  headerActions?: React.ReactNode;
  /** The caller's controls, in the strip under the header. */
  toolbar?: React.ReactNode;
  toolbarLabel?: string;
  rowActions?: FileTreeRowActions;
  /** Extra classes on the two regions, for a consumer pinning a layout. */
  treeClassName?: string;
  contentClassName?: string;
  onNavigate?: (path: string) => void;
  onSelect?: (node: FileNode) => void;
  onActivate?: (node: FileNode) => void;
  onToggle?: (node: FileNode, expanded: boolean) => void;
  onRequestChildren?: (node: FileNode) => void;
  onRetry?: () => void;
  onRefresh?: () => void;
  /** The pane the consumer owns: an editor, a preview, anything. */
  children?: React.ReactNode;
}

const asCssWidth = (width: number | string) => (typeof width === "number" ? `${width}px` : width);

/**
 * A workspace tree beside a region that renders whatever the caller puts in it.
 * Each region scrolls on its own, and nothing here reads or writes data.
 */
export function FileView({
  nodes,
  expandedPaths,
  selectedPath,
  pendingPaths,
  state = { status: "ready" },
  path,
  candidates,
  showTree = true,
  treeWidth = 224,
  headerActions,
  toolbar,
  toolbarLabel,
  rowActions,
  treeClassName,
  contentClassName,
  onNavigate,
  onSelect,
  onActivate,
  onToggle,
  onRequestChildren,
  onRetry,
  onRefresh,
  className,
  style,
  children,
  ...props
}: FileViewProps) {
  const strings = useUiKitStrings().fileView;
  const headerPath = path ?? selectedPath ?? "";

  return (
    <section
      data-slot="file-view"
      aria-label={strings.treeLabel}
      className={cn(
        "oc-surface-elevated relative flex h-full min-h-0 w-full flex-col overflow-hidden",
        className,
      )}
      style={{ ["--file-view-tree-width" as string]: asCssWidth(treeWidth), ...style }}
      {...props}
    >
      <header
        data-slot="file-view-header"
        className="flex h-9 shrink-0 items-center gap-2 border-b px-3 typography-ui-label text-foreground"
      >
        <div className="min-w-0 flex-1">
          <FilePathHeader path={headerPath} candidates={candidates} onNavigate={onNavigate} />
        </div>
        {headerActions ? (
          <div data-slot="file-view-header-actions" className="flex shrink-0 items-center gap-1">
            {headerActions}
          </div>
        ) : null}
      </header>

      {toolbar ? <Toolbar aria-label={toolbarLabel ?? strings.treeLabel}>{toolbar}</Toolbar> : null}

      <div data-slot="file-view-body" className="flex min-h-0 flex-1 flex-row">
        {showTree ? (
          <div
            data-slot="file-view-tree"
            className={cn("flex min-h-0 w-(--file-view-tree-width) shrink-0 flex-col border-e", treeClassName)}
          >
            <FileTree
              nodes={nodes}
              expandedPaths={expandedPaths}
              selectedPath={selectedPath}
              pendingPaths={pendingPaths}
              rowActions={rowActions}
              state={state}
              onRetry={onRetry}
              onRefresh={onRefresh}
              onSelect={onSelect}
              onActivate={onActivate}
              onToggle={onToggle}
              onRequestChildren={onRequestChildren}
            />
          </div>
        ) : null}

        <div
          data-slot="file-view-content"
          className={cn("min-h-0 min-w-0 flex-1 overflow-hidden", contentClassName)}
        >
          {children}
        </div>
      </div>
    </section>
  );
}
