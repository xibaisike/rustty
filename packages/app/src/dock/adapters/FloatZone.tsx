import { DockFloatingZoneFrame } from "@ttyx/ui-kit";
import { useCallback, useEffect, useState } from "react";
import { HostTabsRow } from "../components/surface/HostTabsRow";
import {
  closeInstance,
  homeInstance,
  tabByKey,
  tabKey,
  useShallow,
  useSurfaceZones,
  visibleTab,
} from "../controller/SurfaceZonesController";
import {
  loadFloatZoneView,
  saveFloatZoneView,
} from "../zone/floatLayoutPersistence";
import { setZoneBody, setZoneHeaderSlot } from "../zone/zoneHosts";
import {
  useMinimizedPanel,
  useMinimizedPanelsAvailable,
} from "./MinimizedPanels";
import { initialFloatingRect } from "./ZoneFrame";

/** The floating zone's label, until the user names it. */
const FLOAT_ZONE_NAME = "Floating";

/**
 * Adapter — the dock's floating zone: a card over the workspace that hosts
 * the `float` pane host. Files and terminals opened with `{ home: "float" }`
 * (the file routing's "Floating zone" default, or the drop overlay's float
 * target) live here as tabs. The card unmounts its content by going closed
 * when the last tab leaves; its rect, maximized state, and minimized flag
 * persist, so the next float — and a page reload — reopens where the user
 * left it. A minimized card lists as a "Floating" pill in the shell's one
 * bottom bar (`MinimizedPanels`), beside the minimized dock zones.
 *
 * The panes themselves stay in `SurfacePanes` and portal into the body this
 * frame registers, exactly like a docked zone's content.
 */
export function FloatZone({
  visible = true,
  onVisibleChange,
}: {
  /** The persisted visibility setting (Settings → Features). While off, the
   * card collapses like a minimized one and its pill is the way back. */
  visible?: boolean;
  onVisibleChange?: (visible: boolean) => void;
} = {}) {
  const tabKeys = useSurfaceZones(
    useShallow((state) => state.tabs.float.map(tabKey)),
  );
  const activeKey = useSurfaceZones((state) => {
    const shown = visibleTab(state, "float");
    return shown === null ? null : tabKey(shown);
  });
  // The card's chrome persists: a reload restores its rect, maximized and
  // minimized state beside the tab list the zone store already keeps.
  const [savedView] = useState(loadFloatZoneView);
  const [rect, setRect] = useState(
    () => savedView.rect ?? initialFloatingRect(),
  );
  const [minimized, setMinimized] = useState(savedView.minimized ?? false);
  const [expanded, setExpanded] = useState(savedView.expanded ?? false);
  const open = tabKeys.length > 0;

  useEffect(() => {
    saveFloatZoneView({ rect, minimized, expanded });
  }, [rect, minimized, expanded]);

  // A card with no tabs left has nothing to restore; dropping the minimized
  // flag keeps the next float from reopening hidden.
  useEffect(() => {
    if (!open) setMinimized(false);
  }, [open]);

  const registerBody = useCallback(
    (element: HTMLDivElement | null) => setZoneBody("float", element),
    [],
  );
  const registerHeaderSlot = useCallback(
    (element: HTMLDivElement | null) => setZoneHeaderSlot("float", element),
    [],
  );

  const active = activeKey === null ? null : tabByKey(activeKey);
  const activeSurfaceId = active?.surfaceId;
  const activeInstanceId = active?.id;

  const handleClose = useCallback(() => {
    if (activeSurfaceId === undefined || activeInstanceId === undefined) return;
    closeInstance(activeSurfaceId, activeInstanceId);
  }, [activeInstanceId, activeSurfaceId]);

  const handleEmbedToCenter = useCallback(() => {
    if (activeSurfaceId === undefined || activeInstanceId === undefined) return;
    homeInstance(activeSurfaceId, activeInstanceId, "center");
  }, [activeInstanceId, activeSurfaceId]);

  const handleToggleExpanded = useCallback(
    () => setExpanded((current) => !current),
    [],
  );

  const handleMinimize = useCallback(() => setMinimized(true), []);
  // The pill brings the card back whichever way it went away: a minimize is
  // this card's own state, a hidden zone is the persisted setting — restoring
  // turns the setting back on so the two never disagree.
  const concealed = minimized || !visible;
  const handleRestore = useCallback(() => {
    setMinimized(false);
    if (!visible) onVisibleChange?.(true);
  }, [visible, onVisibleChange]);

  // The shell owns one bottom bar; register this card's pill there while it
  // is minimized or hidden. Without a bar (a standalone frame) minimizing is
  // not offered, so a card can never vanish with no way back.
  const hasMinimizedBar = useMinimizedPanelsAvailable();
  useMinimizedPanel(
    "float",
    concealed && open
      ? { label: FLOAT_ZONE_NAME, icon: null, restore: handleRestore }
      : null,
  );

  return (
    <DockFloatingZoneFrame
      minimized={concealed}
      zone="float"
      open={open}
      expanded={expanded}
      ariaLabel="Floating zone"
      name={FLOAT_ZONE_NAME}
      tabs={<HostTabsRow host="float" />}
      onClose={handleClose}
      onToggleExpanded={handleToggleExpanded}
      onEmbedToCenter={
        activeSurfaceId === undefined ? undefined : handleEmbedToCenter
      }
      floatingRect={rect}
      onMinimize={hasMinimizedBar ? handleMinimize : undefined}
      onRectCommit={setRect}
      onBodyMount={registerBody}
      onHeaderSlotMount={registerHeaderSlot}
    >
      {null}
    </DockFloatingZoneFrame>
  );
}
