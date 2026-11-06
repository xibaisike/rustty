import { DockZoneDropOverlay } from "@ttyx/ui-kit";
import { useZoneDrag } from "../controller/ZoneDragController";

/**
 * Overlay adapter (task 5.3): the `ZoneDragController`'s live drag (label +
 * measured host rects) and hovered host become the kit's purely-controlled
 * `DockZoneDropOverlay` props. The scrim, per-rect targets, hover highlight,
 * and the pointer-following chip are the kit overlay's own chrome.
 */
export function ZoneDropOverlay() {
  const { drag, hovered } = useZoneDrag();
  return (
    <DockZoneDropOverlay
      drag={drag ? { label: drag.label, targets: drag.targets } : null}
      hovered={hovered}
    />
  );
}