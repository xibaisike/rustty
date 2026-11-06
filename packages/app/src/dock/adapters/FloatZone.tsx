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
 * when the last tab leaves; its rect, maximized state, and minimized flag stay
 * with this component, so the next float reopens where the user left it. A
 * minimized card lists as a "Floating" pill in the shell's one bottom bar
 * (`MinimizedPanels`), beside the minimized dock zones.
 *
 * The panes themselves stay in `SurfacePanes` and portal into the body this
 * frame registers, exactly like a docked zone's content.
 */
export function FloatZone() {
  const tabKeys = useSurfaceZones(
    useShallow((state) => state.tabs.float.map(tabKey)),
  );
  const activeKey = useSurfaceZones((state) => {
    const shown = visibleTab(state, "float");
    return shown === null ? null : tabKey(shown);
  });
  const [rect, setRect] = useState(initialFloatingRect);
  const [minimized, setMinimized] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const open = tabKeys.length > 0;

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
  const handleRestore = useCallback(() => setMinimized(false), []);

  // The shell owns one bottom bar; register this card's pill there while it
  // is minimized. Without a bar (a standalone frame) minimizing is not
  // offered, so a card can never vanish with no way back.
  const hasMinimizedBar = useMinimizedPanelsAvailable();
  useMinimizedPanel(
    "float",
    minimized && open
      ? { label: FLOAT_ZONE_NAME, icon: null, restore: handleRestore }
      : null,
  );

  return (
    <DockFloatingZoneFrame
      minimized={minimized}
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
