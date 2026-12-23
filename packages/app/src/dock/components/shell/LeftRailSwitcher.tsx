import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
  useUiKitStrings,
} from "@ttyx/ui-kit";
import { returnSurfaceToZone } from "../../controller/LeftRailController";
import { isLeftRailMember } from "../../surface/leftRailMembership";
import type { SidebarPanelDef } from "../../surface/SidebarRegistry";

interface Props {
  /** The left rail's panels: the registered ones, then the parked ones. */
  panels: readonly SidebarPanelDef[];
  /** The panel the sidebar hosts; the first one when none is selected. */
  activeId: string | undefined;
  onSelect: (id: string) => void;
}

/**
 * View — the left rail's switcher: a tab strip in the sidebar's header row
 * listing the rail's panels. The rail hosts one panel's content at a time;
 * selecting a tab swaps it. A parked panel's tab also offers its way back to
 * the zone layout; a panel that registered on the rail has no move.
 */
export function LeftRailSwitcher({ panels, activeId, onSelect }: Props) {
  const strings = useUiKitStrings();
  if (panels.length === 0) return null;
  return (
    <div
      role="tablist"
      aria-label="Sidebar panels"
      className="flex h-9 shrink-0 items-center gap-1 border-b px-2"
    >
      {panels.map((panel) => {
        const tab = (
          <button
            key={panel.id}
            type="button"
            role="tab"
            aria-selected={panel.id === activeId}
            onClick={() => onSelect(panel.id)}
            className={
              panel.id === activeId
                ? "rounded px-2 py-1 typography-meta text-foreground"
                : "rounded px-2 py-1 typography-meta text-muted-foreground"
            }
          >
            {panel.label}
          </button>
        );
        if (!isLeftRailMember(panel.id)) return tab;
        return (
          <ContextMenu key={panel.id}>
            <ContextMenuTrigger render={<div />}>{tab}</ContextMenuTrigger>
            <ContextMenuContent>
              <ContextMenuItem
                onClick={() => returnSurfaceToZone(panel.id, "right")}
              >
                {strings.dock.moveToRightZone}
              </ContextMenuItem>
              <ContextMenuItem
                onClick={() => returnSurfaceToZone(panel.id, "bottom")}
              >
                {strings.dock.moveToBottomZone}
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
        );
      })}
    </div>
  );
}
