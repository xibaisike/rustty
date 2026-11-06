// derived from: openchamber/packages/ui/src/components/views/FilesView.tsx @ 2b94db847
// The row's two menu affordances: a right-click context menu over the row and
// the overflow trigger that folds the actions that did not fit inline.
// Adapted to the kit's seams: both read the same `FileTreeRowAction[]` the
// caller hands the surface, so the kit never learns what "rename" costs.
import * as React from "react";

import { Button } from "../../components/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "../../components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../components/dropdown-menu";
import { Icon } from "../../icon/Icon";
import type { FileNode, FileTreeRowAction } from "./types";

function MenuEntries({
  actions,
  node,
  separator,
}: {
  actions: readonly FileTreeRowAction[];
  node: FileNode;
  separator?: boolean;
}) {
  return (
    <>
      {separator && actions.length > 0 ? <ContextMenuSeparator /> : null}
      {actions.map((action) => (
        <ContextMenuItem
          key={action.id}
          disabled={action.disabled}
          variant={action.destructive ? "destructive" : "default"}
          onClick={() => action.onSelect(node)}
        >
          {action.icon ? <Icon name={action.icon} className="size-3.5" /> : null}
          {action.label}
        </ContextMenuItem>
      ))}
    </>
  );
}

export interface FileTreeRowMenuProps {
  node: FileNode;
  actions?: readonly FileTreeRowAction[];
  /** Extra entries appended after the row's own actions (a caller's additions). */
  additional?: readonly FileTreeRowAction[];
  /** The row element the menu attaches to. */
  children: React.ReactElement;
}

/**
 * Right-click affordance for a tree row. A row without actions keeps its child
 * untouched — no menu, no trigger, no handler.
 */
export function FileTreeRowMenu({ node, actions, additional, children }: FileTreeRowMenuProps) {
  const entries = [...(actions ?? []), ...(additional ?? [])];
  if (entries.length === 0) return children;

  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent data-slot="file-tree-row-menu">
        <MenuEntries actions={entries} node={node} />
      </ContextMenuContent>
    </ContextMenu>
  );
}

export interface FileTreeOverflowMenuProps {
  node: FileNode;
  actions: readonly FileTreeRowAction[];
  /** Trigger label, from the `fileView` string group. */
  label: string;
}

/** The folded remainder of a row's actions. */
export function FileTreeOverflowMenu({ node, actions, label }: FileTreeOverflowMenuProps) {
  if (actions.length === 0) return null;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="xs" variant="ghost" aria-label={label} onClick={(event) => event.stopPropagation()}>
          <Icon name="more" className="size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent data-slot="file-tree-overflow-content">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.id}
            disabled={action.disabled}
            variant={action.destructive ? "destructive" : "default"}
            onSelect={() => action.onSelect(node)}
          >
            {action.icon ? <Icon name={action.icon} className="size-3.5" /> : null}
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
