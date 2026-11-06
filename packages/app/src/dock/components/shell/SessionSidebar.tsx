import { DockSidebar, type DockSidebarPeek } from "@ttyx/ui-kit";
import { SIDEBAR_MAX_WIDTH, SIDEBAR_MIN_WIDTH } from "../../sidebarPersistence";

// The geometry bounds stay in the persistence util (the neutral module the
// layout model reads too); re-exported here for the established import
// sites (port of the reference `Sidebar` geometry, design D1).
export {
  SIDEBAR_DEFAULT_WIDTH,
  SIDEBAR_MIN_WIDTH,
  SIDEBAR_MAX_WIDTH,
  clampSidebarWidth,
} from "../../sidebarPersistence";

interface Props {
  open: boolean;
  /** The persisted open width; the shell owns it. */
  width: number;
  /** Committed when a resize drag ends. */
  onWidthChange: (width: number) => void;
  /** The collapsed-sidebar hover peek (the kit's `useDockSidebarPeek`). */
  peek?: DockSidebarPeek;
  children: React.ReactNode;
}

/**
 * Adapter — the shell's left column bound to the app (design D1): the kit's
 * `DockSidebar` owns the chrome — open/collapse animation, resize live-write
 * and clamped commit, content-skip, inert rule, and the peek rendering; this
 * adapter passes the shell controller's open/width/peek facts and the
 * width-commit intent through.
 */
export function SessionSidebar({
  open,
  width,
  onWidthChange,
  peek,
  children,
}: Props) {
  return (
    <DockSidebar
      open={open}
      width={width}
      minWidth={SIDEBAR_MIN_WIDTH}
      maxWidth={SIDEBAR_MAX_WIDTH}
      onWidthChange={onWidthChange}
      peek={peek}
    >
      {children}
    </DockSidebar>
  );
}