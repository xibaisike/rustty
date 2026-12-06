import {
  DockFloatingBar,
  type DockFloatingRect,
  DockZoneFrame,
  ZONE_DEFAULT_WIDTH,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "@ttyx/ui-kit";
import { memo, useCallback, useEffect, useRef, useState } from "react";
import { HostTabsRow } from "../components/surface/HostTabsRow";
import { ZoneHeaderSlotProvider } from "../components/zone/zoneHeaderSlot";
import {
  activeSurfaceOfZone,
  closeZone,
  homeInstance,
  isZoneExpanded,
  isZoneOpen,
  type SurfaceZonesState,
  setHostSize,
  setSurfaceSize,
  sizeOfHost,
  sizeOfSurface,
  toggleZoneExpanded,
  useShallow,
  useSurfaceZones,
  zoneActiveInstance,
  zoneShowsTabs,
} from "../controller/SurfaceZonesController";
import { getPanelById } from "../surface/SidebarRegistry";
import { isInstanceSurface } from "../surface/surfaceInstances";
import {
  loadZoneCardView,
  saveZoneCardView,
} from "../zone/floatLayoutPersistence";
import {
  type SurfaceZone,
  setZoneBody,
  setZoneHeaderSlot,
  useZoneHeaderSlotElement,
} from "../zone/zoneHosts";
import { notifyZoneResizeSettled } from "../zone/zoneResizeSettle";
import {
  type FloatedZones,
  isZoneFloating,
  useFloatingZones,
} from "./FloatingZones";
import {
  useMinimizedPanel,
  useMinimizedPanelsAvailable,
} from "./MinimizedPanels";

// Re-export the zone geometry constants so the app keeps reading them from the
// frame module even after the ported component is gone (design D1 keeps the
// kit as the one source for chrome geometry).
export {
  ZONE_DEFAULT_HEIGHT,
  ZONE_DEFAULT_WIDTH,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "@ttyx/ui-kit";

const FLOATING_EDITOR_WIDTH = 560;
const FLOATING_EDITOR_HEIGHT = 480;
const FLOATING_EDGE_GAP = 24;
const FLOATING_RAIL_RESERVE = 44;
const FLOATING_TOP = 88;

/** A floating card's first position: top-right, clear of the rail and sidebar. */
export const initialFloatingRect = (): DockFloatingRect => {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const width = Math.min(
    FLOATING_EDITOR_WIDTH,
    Math.max(320, viewportWidth - FLOATING_EDGE_GAP * 2),
  );
  const height = Math.min(
    FLOATING_EDITOR_HEIGHT,
    Math.max(240, viewportHeight - FLOATING_TOP - FLOATING_EDGE_GAP),
  );
  return {
    // Keep the rail strip clear: the card floats beside it, not over it.
    x: Math.max(
      FLOATING_EDGE_GAP,
      viewportWidth - width - FLOATING_EDGE_GAP - FLOATING_RAIL_RESERVE,
    ),
    y: FLOATING_TOP,
    width,
    height,
  };
};

/** A rail pop-out's first rect: a 3:2 card centered in the viewport. */
const FLOATING_PANEL_ASPECT = 3 / 2;
export const centeredPanelRect = (): DockFloatingRect => {
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  let width = Math.min(
    viewportWidth * 0.6,
    viewportWidth - FLOATING_EDGE_GAP * 2,
  );
  let height = width / FLOATING_PANEL_ASPECT;
  const maxHeight = viewportHeight - FLOATING_EDGE_GAP * 2;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * FLOATING_PANEL_ASPECT;
  }
  width = Math.max(ZONE_MIN_WIDTH, Math.round(width));
  height = Math.max(ZONE_MIN_HEIGHT, Math.round(height));
  return {
    x: Math.max(0, Math.round((viewportWidth - width) / 2)),
    y: Math.max(0, Math.round((viewportHeight - height) / 2)),
    width,
    height,
  };
};

/**
 * The rect a docked zone hands its floating presentation: the zone card's
 * current viewport box, kept inside the viewport and up to the zone
 * minimums. The fallback covers an unmeasured card (and non-DOM tests).
 */
const floatingRectFromZone = (
  zone: SurfaceZone,
  fallback: DockFloatingRect,
): DockFloatingRect => {
  if (typeof document === "undefined" || typeof window === "undefined") {
    return fallback;
  }
  const card = document.querySelector<HTMLElement>(
    `[data-context-zone="${zone}"][data-context-panel-open] [data-zone-card]`,
  );
  if (!card) return fallback;
  const rect = card.getBoundingClientRect();
  if (rect.width < 1 || rect.height < 1) return fallback;
  const width = Math.round(
    Math.min(Math.max(rect.width, ZONE_MIN_WIDTH), window.innerWidth),
  );
  const height = Math.round(
    Math.min(Math.max(rect.height, ZONE_MIN_HEIGHT), window.innerHeight),
  );
  return {
    x: Math.round(
      Math.min(Math.max(rect.left, 0), Math.max(0, window.innerWidth - width)),
    ),
    y: Math.round(
      Math.min(Math.max(rect.top, 0), Math.max(0, window.innerHeight - height)),
    ),
    width,
    height,
  };
};

/** The width the other side zone holds, by the store and not by the DOM. */
const otherSideReservedWidth = (
  state: SurfaceZonesState,
  zone: SurfaceZone,
  floated: FloatedZones,
): number => {
  const otherSide = zone === "right" ? "left" : "right";
  if (zone === "bottom" || !isZoneOpen(state, otherSide)) return 0;
  const active = activeSurfaceOfZone(state, otherSide);
  if (active === null) return 0;
  // A floating card (static policy or the user's pop-out) sits over the row
  // without taking a seat in it.
  if (isZoneFloating(floated, otherSide, active)) return 0;
  return sizeOfSurface(state, active)?.width ?? ZONE_DEFAULT_WIDTH;
};

/**
 * Zone-frame adapter (design D1/D3, task 5.1): the thin app seam that binds
 * `SurfaceZonesController`, `zoneHosts`, `zoneResizeSettle`, and the shell's
 * layout animation to the kit's controlled `DockZoneFrame`. Store reads become
 * the kit's props; drag commits, the settle notice, and the header/body mount
 * points leave through the kit's callbacks. The resize gesture, measurement,
 * and animation announcements are the kit frame's own chrome.
 *
 * Presentation is adapter state shared per shell: the statically floating
 * editor keeps its card, any surface can be popped out from its origin zone
 * (`FloatingZones`), and a floating instance tab embeds into the center host.
 * Only a floating presentation offers minimize; its pill registers with the
 * shell's one bottom bar (`MinimizedPanels`).
 *
 * Memoized: the right frame is a child of the context rail, so every rail
 * interaction re-renders the shell column. The frame's only prop is its zone;
 * its live facts arrive through store subscriptions, which bypass the memo —
 * a rail click must not re-render (or remount) the zone frame and disturb its
 * pop-out presentation.
 */
export const ContextPanel = memo(function ContextPanel({
  zone,
}: {
  zone: SurfaceZone;
}) {
  const isVertical = zone === "bottom";
  const floatingZones = useFloatingZones();

  // The same primitive-projection selector the frame used to own directly:
  // the frame re-renders only when its own view facts or the other side's
  // reserved width change, never on an unrelated zone or tab commit. The
  // other side's floating presentation is read here too: a popped-out zone
  // asks the row for no room.
  const zoneView = useSurfaceZones(
    useShallow((state) => {
      const active = activeSurfaceOfZone(state, zone);
      const showsTabsNow = zoneShowsTabs(state, zone);
      const hostSize = sizeOfHost(state, zone);
      const surfaceSize =
        active !== null ? sizeOfSurface(state, active) : undefined;
      return {
        activeSurface: active,
        isExpanded: isZoneExpanded(state, zone),
        showsTabs: showsTabsNow,
        manualSize:
          active === null
            ? null
            : showsTabsNow
              ? ((isVertical ? hostSize?.height : hostSize?.width) ?? null)
              : ((isVertical ? surfaceSize?.height : surfaceSize?.width) ??
                null),
        otherSideReserved: otherSideReservedWidth(
          state,
          zone,
          floatingZones.floated,
        ),
      };
    }),
  );

  const activeSurface = zoneView.activeSurface;
  const surfaceDef = activeSurface ? getPanelById(activeSurface) : undefined;
  const isOpen = activeSurface !== null;
  const showsTabs = zoneView.showsTabs;
  const showsTabsRef = useRef(showsTabs);
  showsTabsRef.current = showsTabs;

  // The tab this zone shows, when it shows its strip: the embed action moves
  // exactly this instance into the center host.
  const zoneTabId = useSurfaceZones(
    (state) => zoneActiveInstance(state, zone)?.id ?? null,
  );

  // The header toolbar slot and the pane body land in the host registry
  // (zoneHosts.ts): keep-alive panes portal into this zone's body, and the
  // slot goes to the pane it shows. The frame itself reports the mount points
  // through callbacks.
  const headerSlotEl = useZoneHeaderSlotElement(zone);
  const registerBody = useCallback(
    (element: HTMLDivElement | null) => setZoneBody(zone, element),
    [zone],
  );
  const registerHeaderSlot = useCallback(
    (element: HTMLDivElement | null) => setZoneHeaderSlot(zone, element),
    [zone],
  );

  const handleClose = useCallback(() => closeZone(zone), [zone]);
  const handleToggleExpanded = useCallback(
    () => toggleZoneExpanded(zone),
    [zone],
  );
  const handleResizeCommit = useCallback(
    (finalSize: number) => {
      if (!activeSurface) return;
      // The drag sized whichever mode the zone was in when it started: the
      // host while it shows tabs, the surface while it shows a panel.
      const size = isVertical ? { height: finalSize } : { width: finalSize };
      if (showsTabsRef.current) setHostSize(zone, size);
      else setSurfaceSize(activeSurface, size);
    },
    [activeSurface, isVertical, zone],
  );

  const SurfaceContent = surfaceDef?.content;
  const body =
    SurfaceContent && !isInstanceSurface(activeSurface ?? "") ? (
      <ZoneHeaderSlotProvider value={headerSlotEl}>
        <SurfaceContent />
      </ZoneHeaderSlotProvider>
    ) : null;

  // A popped-out panel's card lives in the shell's floating layer
  // (`FloatingPanelCards`), not in this frame: it outlives the zone's docked
  // seat, so this frame never floats for a panel and its seat closes while the
  // popped-out panel is what the zone shows. An instance surface's pop-out
  // carries the zone's tab list and stays this frame's own card.
  const activeIsPoppedPanel =
    activeSurface !== null &&
    !isInstanceSurface(activeSurface) &&
    floatingZones.floated[activeSurface] !== undefined;
  const isPoppedOut =
    activeSurface !== null &&
    isInstanceSurface(activeSurface) &&
    floatingZones.floated[activeSurface] === zone;
  // The statically floating surfaces (the editor) float wherever they live,
  // and an instance pop-out floats this frame. A panel pop-out floats in the
  // layer instead, so this frame stays docked (and closed) for it.
  const isFloating =
    isZoneFloating(floatingZones.floated, zone, activeSurface) &&
    !activeIsPoppedPanel;
  const dockedOpen = isOpen && !activeIsPoppedPanel;
  // The floating card's chrome persists per zone: a reload restores the card
  // (left zone included) at its rect, minimized flag, and renamed label.
  const [savedCard] = useState(() => loadZoneCardView(zone));
  const [floatingRect, setFloatingRect] = useState(
    () => savedCard.rect ?? initialFloatingRect(),
  );
  const [minimized, setMinimized] = useState(savedCard.minimized ?? false);
  const [renamed, setRenamed] = useState<string | null>(
    savedCard.renamed ?? null,
  );

  useEffect(() => {
    saveZoneCardView(zone, { rect: floatingRect, minimized, renamed });
  }, [zone, floatingRect, minimized, renamed]);

  // A minimized card has no chrome of its own to restore it: resetting when the
  // zone closes or stops floating keeps the rail and tab paths able to bring
  // the editor back. A pop-out card of its own keeps its own minimized state.
  useEffect(() => {
    if (!isOpen || !isFloating) setMinimized(false);
  }, [isFloating, isOpen]);

  // An instance surface's card carries the zone's tabs, so its pop-out ends
  // when the zone closes or moves on to another surface. A panel's pop-out is
  // independent of this frame (its card lives in the floating layer) and is not
  // evicted here. The static floating surfaces follow `isFloatingSurface`.
  useEffect(() => {
    for (const [surfaceId, origin] of Object.entries(floatingZones.floated)) {
      if (origin !== zone || !isInstanceSurface(surfaceId)) continue;
      if (!isOpen || surfaceId !== activeSurface) {
        floatingZones.dockSurface(surfaceId);
      }
    }
  }, [activeSurface, floatingZones, isOpen, zone]);

  // Leaving the tree (the narrow layout drops the zones) drops the pop-out
  // too, so a widened shell comes back docked.
  const floatingZonesRef = useRef(floatingZones);
  floatingZonesRef.current = floatingZones;
  useEffect(
    () => () => floatingZonesRef.current.setFloated(zone, null),
    [zone],
  );

  const label = isFloating
    ? (renamed ?? surfaceDef?.label ?? "")
    : (surfaceDef?.label ?? "");

  // Dock an instance pop-out back: the zone shows it again and the rail icon
  // returns with it. (A panel pop-out docks through its own layer card.)
  const handleDockPopOut = useCallback(() => {
    if (activeSurface === null || !isInstanceSurface(activeSurface)) return;
    floatingZones.dockSurface(activeSurface);
  }, [activeSurface, floatingZones]);

  const handleRestore = useCallback(() => {
    if (minimized) {
      setMinimized(false);
      return;
    }
    // A visible pop-out's pill docks the panel back into its zone; the rail
    // icon returns with it.
    handleDockPopOut();
  }, [handleDockPopOut, minimized]);

  // Pop the docked surface out from its origin zone: seed the card with the
  // zone card's own box so it continues from where it was, not from the
  // editor's default position.
  const handleFloat = useCallback(() => {
    if (activeSurface === null) return;
    setFloatingRect(floatingRectFromZone(zone, floatingRect));
    floatingZones.setFloated(zone, activeSurface);
  }, [activeSurface, floatingRect, floatingZones, zone]);

  // Embed the floating card's shown tab in the center host. Only an instance
  // surface has a tab the center can host; a single-instance panel has no
  // center destination, so the action is not offered for it.
  const handleEmbedToCenter = useCallback(() => {
    if (
      activeSurface === null ||
      !isInstanceSurface(activeSurface) ||
      zoneTabId === null
    ) {
      return;
    }
    homeInstance(activeSurface, zoneTabId, "center");
    floatingZones.dockSurface(activeSurface);
    setMinimized(false);
  }, [activeSurface, floatingZones, zone, zoneTabId]);

  // The shell owns one bottom bar; register this frame's pill there. The pill
  // is the floating presentation's minimize and an instance pop-out's stand-in
  // while the zone frame itself is the card; a panel pop-out keeps its own pill
  // in the shell's floating layer (`FloatingPanelCards`). A standalone frame
  // (no shell provider) keeps its own bar.
  const hasMinimizedBar = useMinimizedPanelsAvailable();
  const pillLabel = (renamed ?? surfaceDef?.label ?? "") || zone;
  const pillIcon = surfaceDef?.icon ?? null;
  const showsPill = isOpen && isFloating && (minimized || isPoppedOut);
  useMinimizedPanel(
    zone,
    showsPill
      ? {
          label: pillLabel,
          icon: pillIcon,
          restore: handleRestore,
        }
      : null,
  );

  const floatingBar =
    !hasMinimizedBar && showsPill ? (
      <DockFloatingBar
        items={[{ key: zone, label: pillLabel, icon: pillIcon }]}
        onRestore={handleRestore}
      />
    ) : null;

  return (
    <>
      <DockZoneFrame
        zone={zone}
        variant={isFloating ? "floating" : "docked"}
        open={dockedOpen}
        expanded={zoneView.isExpanded}
        minimized={isFloating && minimized}
        manualSize={zoneView.manualSize}
        otherSideReserved={zoneView.otherSideReserved}
        floatingRect={isFloating ? floatingRect : undefined}
        name={isFloating ? label : undefined}
        ariaLabel={label ? `${label} zone` : `${zone} zone`}
        title={
          surfaceDef ? (
            <>
              {surfaceDef.icon}
              <span className="ttyd-zone__title-label">{label}</span>
            </>
          ) : null
        }
        tabs={<HostTabsRow host={zone} />}
        onClose={handleClose}
        onToggleExpanded={handleToggleExpanded}
        onFloat={
          floatingZones.available && !isFloating && activeSurface !== null
            ? handleFloat
            : undefined
        }
        onEmbedToCenter={
          isFloating &&
          activeSurface !== null &&
          isInstanceSurface(activeSurface) &&
          zoneTabId !== null
            ? handleEmbedToCenter
            : undefined
        }
        onResizeCommit={handleResizeCommit}
        onResizeSettled={notifyZoneResizeSettled}
        onMinimize={isFloating ? () => setMinimized(true) : undefined}
        onRectCommit={isFloating ? setFloatingRect : undefined}
        onRenameCommit={isFloating ? setRenamed : undefined}
        onBodyMount={registerBody}
        onHeaderSlotMount={registerHeaderSlot}
      >
        {body}
      </DockZoneFrame>
      {floatingBar}
    </>
  );
});
