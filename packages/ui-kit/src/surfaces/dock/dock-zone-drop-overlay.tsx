// derived from: ttyx/packages/app/src/dock/components/zone/ZoneDropOverlay.tsx @ 15aff70
// Adaptations: the drag session arrives as controlled props instead of a
// controller read (design D1 of extract-dock-layout-into-ui-kit); target
// labels come from the kit i18n seam.
// provenance: extract-dock-layout-into-ui-kit (openspec)
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useUiKitStrings } from "../../i18n";
import {
  DOCK_DROP_TARGETS,
  type DockDropTarget,
  type DockDropTargetRect,
} from "./types";

/**
 * The drop targets while a surface or tab is dragged, over a scrim, and a
 * chip with its name under the pointer (port of the app's `ZoneDropOverlay`).
 * The float card is painted last, over the host tiling, and reads as a
 * floating destination rather than a dock seat. Pointer-transparent: the drag
 * source keeps the gesture. The chip follows the pointer by writing its own
 * transform, so a drag renders React only when the hovered target changes.
 */

export interface DockZoneDropOverlayProps {
  /** The live drag: the label under the pointer and the targets' rects. */
  drag: {
    label: string;
    targets: Partial<Record<DockDropTarget, DockDropTargetRect | null>>;
  } | null;
  /** The target the pointer is over. */
  hovered: DockDropTarget | null;
  container?: HTMLElement | null;
}

export function DockZoneDropOverlay({
  drag,
  hovered,
  container,
}: DockZoneDropOverlayProps) {
  const strings = useUiKitStrings();
  const chipRef = useRef<HTMLDivElement | null>(null);
  // The scrim fades in on the frame after the overlay mounts.
  const [entered, setEntered] = useState(false);
  useEffect(() => {
    if (!drag) {
      setEntered(false);
      return undefined;
    }
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, [drag]);

  useEffect(() => {
    if (!drag) return undefined;
    const onMove = (event: PointerEvent) => {
      const chip = chipRef.current;
      if (chip) {
        chip.style.transform = `translate(${event.clientX + 12}px, ${event.clientY + 12}px)`;
      }
    };
    window.addEventListener("pointermove", onMove);
    return () => window.removeEventListener("pointermove", onMove);
  }, [drag]);

  if (!drag) return null;

  const labels: Record<DockDropTarget, string> = {
    "left-rail": strings.dock.dropTargetLeftRail,
    bottom: strings.dock.dropTargetBottom,
    right: strings.dock.dropTargetRight,
    center: strings.dock.dropTargetCenter,
    float: strings.dock.dropTargetFloat,
  };

  const zoneDropOverlay = (
    <div className="ttyd-zone-drop" data-zone-drop="" aria-hidden="true">
      {/* Dims the app around the targets; the dialog scrim's tone, lighter
          and without blur so the layout under the targets stays
          recognisable. */}
      <div
        className={`ttyd-zone-drop__scrim${
          entered ? " ttyd-zone-drop__scrim--entered" : ""
        }`}
      />
      {DOCK_DROP_TARGETS.map((target) => {
        const rect = drag.targets[target];
        if (!rect || rect.width <= 0 || rect.height <= 0) return null;
        const active = hovered === target;
        return (
          <div
            key={target}
            data-zone-drop-target={target}
            className={`ttyd-zone-drop__target${
              target === "float"
                ? " ttyd-zone-drop__target--float oc-glass-floating"
                : ""
            }${active ? " ttyd-zone-drop__target--active" : ""}`}
            style={{
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
            }}
          >
            <span className="ttyd-zone-drop__target-label">
              {labels[target]}
            </span>
          </div>
        );
      })}
      <div ref={chipRef} className="ttyd-zone-drop__chip">
        {drag.label}
      </div>
    </div>
  );

  if (container) {
    return createPortal(zoneDropOverlay, container);
  }
  return zoneDropOverlay;
}
