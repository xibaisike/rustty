import { Tab, Tabs } from "@ttyx/ui-kit";
import {
  activateSurface,
  activeSurfaceOfZone,
  type SurfaceZone,
  type SurfaceZonesState,
  surfacesInZone,
  useShallow,
  useSurfaceZones,
  zoneShowsTabs,
} from "../../controller/SurfaceZonesController";
import { getPanelById } from "../../surface/SidebarRegistry";
import { isInstanceSurface } from "../../surface/surfaceInstances";
import { useSidebarPanelsVersion } from "../../surface/useSidebarPanels";

/** The zone's single-instance panels, in registration order. */
const panelIdsInZone = (state: SurfaceZonesState, zone: SurfaceZone) =>
  surfacesInZone(state, zone).filter((id) => !isInstanceSurface(id));

/**
 * A zone's single-instance panels as tabs: one per panel homed in the zone,
 * the shown one selected. The rail's icons switch the right zone's panels;
 * a zone holding rail-hidden panels (the bottom zone's extension surfaces)
 * has no icons to switch with, so it carries its own strip instead.
 */
export function PanelTabsRow({ zone }: { zone: SurfaceZone }) {
  // Panels register and leave at runtime (the extension views): the strip
  // reads the registry during render, so it re-reads on every change.
  useSidebarPanelsVersion();
  const panelIds = useSurfaceZones(
    useShallow((state) =>
      zoneShowsTabs(state, zone) ? [] : panelIdsInZone(state, zone),
    ),
  );
  const activeId = useSurfaceZones((state) =>
    zoneShowsTabs(state, zone) ? null : activeSurfaceOfZone(state, zone),
  );

  // One frame with no rail-hidden panel keeps the plain panel header.
  if (!panelIds.some((id) => getPanelById(id)?.hiddenFromRail)) return null;

  return (
    <div data-zone-panel-tabs={zone}>
      <Tabs
        value={activeId ?? ""}
        onValueChange={activateSurface}
        variant="button"
        overflow="hidden"
        aria-label={`${zone} zone tabs`}
        className="min-w-0"
        tabListClassName="ttyd-zone-tabs"
      >
        {panelIds.map((id) => {
          const panel = getPanelById(id);
          if (!panel) return null;
          return (
            <Tab
              key={id}
              value={id}
              data-zone-panel-tab={id}
              title={panel.label}
            >
              {panel.icon}
              <span className="ttyd-zone-tabs__label" title={panel.label}>
                {panel.label}
              </span>
            </Tab>
          );
        })}
      </Tabs>
    </div>
  );
}
