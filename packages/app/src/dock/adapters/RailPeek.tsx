import { useState } from "react";
import { DockRailPeek } from "@ttyx/ui-kit";
import { ZoneHeaderSlotProvider } from "../components/zone/zoneHeaderSlot";
import type { RailPeek } from "../controller/RailPeekController";
import {
  sizeOfSurface,
  useShallow,
  useSurfaceZones,
  type SurfaceZone,
} from "../controller/SurfaceZonesController";
import { getPanelById, isSurfacePanel } from "../surface/SidebarRegistry";
import { isInstanceSurface } from "../surface/surfaceInstances";

interface Props {
  /** Which of the three edges this card belongs to. */
  zone: SurfaceZone;
  /** The shell's live preview state. */
  peek: RailPeek;
}

/**
 * Peek-card adapter (task 5.3): the shell's `RailPeek` state machine becomes
 * the kit's controlled `DockRailPeek` props — the preview, phase, remembered
 * size, and the dismiss/hover/slide-end intents. The card geometry, the slide,
 * and the exiting-phase inert rule are the kit card's own chrome.
 */
export function RailPeekPanel({ zone, peek }: Props) {
  const entry =
    peek.peek !== null && peek.peek.zone === zone ? peek.peek : null;
  const panel = entry ? getPanelById(entry.surfaceId) : undefined;
  const shown =
    entry !== null &&
    panel !== undefined &&
    isSurfacePanel(panel) &&
    !isInstanceSurface(panel.id);
  const peekedSurfaceId = shown && panel !== undefined ? panel.id : null;

  // The remembered size of the previewed surface, selected as primitives: the
  // card re-renders on a zone commit only when that size really changes.
  const remembered = useSurfaceZones(
    useShallow((state) => {
      const size =
        peekedSurfaceId === null
          ? undefined
          : sizeOfSurface(state, peekedSurfaceId);
      return { width: size?.width ?? null, height: size?.height ?? null };
    }),
  );

  // The previewed panel publishes its own toolbar into this card's header,
  // through a slot of its own, so the docked zone's header is left alone.
  const [headerSlot, setHeaderSlot] = useState<HTMLDivElement | null>(null);

  if (!shown || entry === null || panel === undefined) return null;

  const SurfaceContent = panel.content;

  return (
    <DockRailPeek
      zone={zone}
      surfaceId={panel.id}
      phase={entry.phase}
      animationMs={peek.animationMs}
      overlayRef={peek.overlayRef}
      ariaLabel={`${panel.label} preview`}
      title={
        <>
          {panel.icon}
          <span className="ttyd-zone__title-label">{panel.label}</span>
        </>
      }
      rememberedSize={remembered}
      onHeaderSlotMount={setHeaderSlot}
      onDismiss={peek.dismiss}
      onPointerEnter={peek.panelHandlers.onPointerEnter}
      onPointerLeave={peek.panelHandlers.onPointerLeave}
      onAnimationEnd={peek.panelHandlers.onAnimationEnd}
    >
      <ZoneHeaderSlotProvider value={headerSlot}>
        <SurfaceContent />
      </ZoneHeaderSlotProvider>
    </DockRailPeek>
  );
}