// derived from: ttyx/packages/app/src/dock/components/shell/ControlCluster.tsx @ 15aff70
// and ttyx/packages/app/src/dock/components/shell/sidebar.scss @ 15aff70
// Adaptations: every app seam becomes a controlled prop (design D1 of
// extract-dock-layout-into-ui-kit): the open state, the toggle intent, and the
// sidebar-peek trigger handlers arrive from the caller; the toggle owns the
// corner chrome, the tooltip timing, the glyph size, and the measured
// `--ttyd-cluster-width/--ttyd-cluster-height` publication the workspace
// reserve policy reads.
// provenance: extract-dock-layout-into-ui-kit (openspec)
import { VscLayoutSidebarLeft} from "react-icons/vsc";
import {
  useEffect,
  useRef,
  type PointerEvent as ReactPointerEvent,
} from "react";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/tooltip";
import { Icon } from "../../icon/Icon";
import { useUiKitStrings } from "../../i18n";

// Same hover delay as the context rail's tooltips.
const TOGGLE_TOOLTIP_DELAY_MS = 150;

export interface DockSidebarTogglePeekHandlers {
  onPointerEnter?: (event: ReactPointerEvent) => void;
  onPointerLeave?: () => void;
}

export interface DockSidebarToggleProps {
  /** Whether the session sidebar is open — the toggle reports it as pressed. */
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  peekTriggerHandlers?: DockSidebarTogglePeekHandlers;
}

/**
 * The persistent sidebar toggle at the shell's start-top corner. Rendered
 * once by the layout, absolutely positioned above the sidebar and work area,
 * so it never migrates or re-mounts while the sidebar animates. It publishes
 * its measured footprint as `--ttyd-cluster-height` / `--ttyd-cluster-width`
 * on the document element so the row beneath it can reserve matching space
 * when the sidebar closes (the `[data-cluster-reserve]` reserve policy in the
 * kit dock sheet).
 */
export function DockSidebarToggle({
  sidebarOpen,
  onToggleSidebar,
  peekTriggerHandlers,
}: DockSidebarToggleProps) {
  const toggleRef = useRef<HTMLDivElement | null>(null);
  const strings = useUiKitStrings();

  useEffect(() => {
    const element = toggleRef.current;
    if (!element) return undefined;
    const publish = () => {
      const rect = element.getBoundingClientRect();
      document.documentElement.style.setProperty(
        "--ttyd-cluster-width",
        `${Math.round(rect.width)}px`,
      );
      document.documentElement.style.setProperty(
        "--ttyd-cluster-height",
        `${Math.round(rect.height)}px`,
      );
    };
    publish();
    if (typeof ResizeObserver === "undefined") return undefined;
    const observer = new ResizeObserver(publish);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div ref={toggleRef} className="ttyd-control-cluster" data-control-cluster="">
      <Tooltip delayDuration={TOGGLE_TOOLTIP_DELAY_MS}>
        <TooltipTrigger asChild>
          <button
            type="button"
            className="ttyd-control-cluster__button"
            aria-label={strings.dock.toggleSidebar}
            aria-pressed={sidebarOpen}
            onClick={onToggleSidebar}
            onPointerEnter={peekTriggerHandlers?.onPointerEnter}
            onPointerLeave={peekTriggerHandlers?.onPointerLeave}
          >
                <VscLayoutSidebarLeft />
            {/*<Icon name="layout-left" width={18} height={18} />*/}
          </button>
        </TooltipTrigger>
        <TooltipContent side="bottom" sideOffset={6}>
          {strings.dock.toggleSidebarHint}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
