import { DockRailPeek } from "@ttyx/ui-kit";
import { useLayoutEffect, useState } from "react";
import { ZoneHeaderSlotProvider } from "../components/zone/zoneHeaderSlot";
import type { RailPeek } from "../controller/RailPeekController";
import {
  type SurfaceZone,
  sizeOfSurface,
  useShallow,
  useSurfaceZones,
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

  // Adhere to the rail icon: the card sits level with the icon that summoned
  // it, not centred on the edge. The icon marks itself while peeked
  // (`data-rail-peeking`); measuring it against the card's lane gives the
  // card's offset and the pop's growth origin. Re-measured when the card or
  // lane resizes (content loading, window) and once the entrance transform
  // settles, since a rect read mid-pop carries the animation's transform.
  useLayoutEffect(() => {
    const aside = peek.overlayRef.current;
    // No layout engine (test environment): nothing to measure or place.
    if (
      aside === null ||
      peekedSurfaceId === null ||
      zone === "bottom" ||
      typeof ResizeObserver === "undefined"
    ) {
      return undefined;
    }
    const place = () => {
      const card = aside.querySelector<HTMLElement>(".ttyd-zone__card");
      const icon =
        Array.from(
          document.querySelectorAll<HTMLElement>("[data-rail-peeking]"),
        ).find((el) => el.dataset.railPeeking === peekedSurfaceId) ?? null;
      if (card === null || icon === null) return;
      const lane = aside.getBoundingClientRect();
      const mark = icon.getBoundingClientRect();
      const centerY = mark.top + mark.height / 2 - lane.top;
      const top = Math.max(
        0,
        Math.min(
          centerY - card.offsetHeight / 2,
          aside.clientHeight - card.offsetHeight,
        ),
      );
      aside.style.setProperty("--ttyd-rail-peek-offset", `${top}px`);
      aside.style.setProperty("--ttyd-rail-peek-origin-y", `${centerY}px`);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(aside);
    const card = aside.querySelector(".ttyd-zone__card");
    if (card !== null) observer.observe(card);
    const settled = (event: AnimationEvent) => {
      if (event.target === aside) place();
    };
    aside.addEventListener("animationend", settled);
    return () => {
      observer.disconnect();
      aside.removeEventListener("animationend", settled);
    };
  }, [peekedSurfaceId, zone, peek.overlayRef]);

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
