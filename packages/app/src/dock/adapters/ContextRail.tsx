import {
  DockContextRail,
  DockContextRailItem,
  type DockRailItemDescriptor,
  type DockRailMoveDestination,
  type DockZone,
} from "@ttyx/ui-kit";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { useSharedGitRepository } from "../../components/git/useSharedGitRepository";
import { parkSurfaceOnLeftRail } from "../controller/LeftRailController";
import {
  getSurfaceZonesState,
  litSurfaces,
  moveInstanceSurfaceToZone,
  moveSurfaceToZone,
  type SurfaceZone,
  useShallow,
  useSurfaceZones,
  zoneOfSurface,
} from "../controller/SurfaceZonesController";
import {
  startZoneDragGesture,
  type ZoneDragGesture,
} from "../controller/ZoneDragController";
import { floatSurface } from "../controller/ZoneFloatController";
import {
  type SidebarPanelDef,
  sortRightPanels,
} from "../surface/SidebarRegistry";
import { isInstanceSurface } from "../surface/surfaceInstances";
import { ZONED_DROP_TARGETS } from "../zone/zoneDropTargets";
import { useFloatingZones } from "./FloatingZones";
import { useMinimizedPanel } from "./MinimizedPanels";

/** arrayMove without pulling dnd-kit back into the app: the DnD chrome lives in
 * the kit now (design D5); the app only maps two dropped ids into a full order. */
const moveElement = <T,>(list: readonly T[], from: number, to: number): T[] => {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
};

/**
 * The moves a rail item's menu offers: a panel may join the left rail, an
 * instance surface stays in the zones (the rail hosts panels only).
 */
const moveDestinationsOf = (id: string): readonly DockRailMoveDestination[] =>
  isInstanceSurface(id)
    ? ["right", "bottom"]
    : ["right", "bottom", "left-rail"];

/**
 * Badge wiring for one rail surface, ported from the reference: the git icon
 * carries the active repository's changed-files count while it is positive and
 * the Info surface — the only other surface that renders that count — is not on
 * screen.
 */
function computeRailBadge(
  panel: SidebarPanelDef,
  lit: ReadonlySet<string>,
  changedCount: number,
): {
  badgeCount: number | null;
  badgeAriaLabel: string | null;
  badgeDescription: string | null;
} {
  const visible = panel.id === "git" && !lit.has("info") && changedCount > 0;
  if (!visible) {
    return { badgeCount: null, badgeAriaLabel: null, badgeDescription: null };
  }
  const noun = changedCount === 1 ? "changed file" : "changed files";
  return {
    badgeCount: changedCount,
    badgeAriaLabel: `${panel.label}, ${changedCount} ${noun}`,
    badgeDescription: `${changedCount} ${noun}`,
  };
}

export interface ContextPanelRailItemProps {
  panel: SidebarPanelDef;
  isActive: boolean;
  onSelect: (id: string) => void;
  buttonRef?: (el: HTMLButtonElement | null) => void;
  /** The pointer rested on this icon (mouse only previews; type rides along). */
  onHover?: (id: string, pointerType: string) => void;
  onLeaveHover?: () => void;
  /** This surface's preview card is on screen. */
  isPeeking?: boolean;
  /** Numeric badge (the Git changed-files count); positive values only. */
  badgeCount?: number | null;
  badgeAriaLabel?: string | null;
  badgeDescription?: string | null;
  orderNumber?: number | null;
  showOrderNumber?: boolean;
}

/**
 * Rail-item adapter: the app's `SidebarPanelDef` resolved into the kit's plain
 * `DockRailItemDescriptor`, with the live zone and the move-to-zone intent
 * mapped to the zone store behind the kit item's callbacks.
 */
export function ContextPanelRailItem({
  panel,
  isActive,
  onSelect,
  buttonRef,
  onHover,
  onLeaveHover,
  isPeeking = false,
  badgeCount = null,
  badgeAriaLabel = null,
  badgeDescription = null,
  orderNumber = null,
  showOrderNumber = false,
}: ContextPanelRailItemProps) {
  // The surface's zone next to the move menu, live: the item re-renders its
  // menu only when this surface's zone changes.
  const currentZone = useSurfaceZones((state) =>
    zoneOfSurface(state, panel.id),
  );
  const item: DockRailItemDescriptor = {
    id: panel.id,
    label: panel.label,
    description: panel.description,
    icon: panel.icon,
    currentZone,
    moveDestinations: moveDestinationsOf(panel.id),
    badge:
      badgeCount != null && badgeCount > 0
        ? {
            count: badgeCount,
            ariaLabel: badgeAriaLabel ?? panel.label,
            description: badgeDescription ?? "",
          }
        : null,
  };
  return (
    <DockContextRailItem
      item={item}
      isActive={isActive}
      onSelect={onSelect}
      buttonRef={buttonRef}
      onHover={onHover}
      onLeaveHover={onLeaveHover}
      isPeeking={isPeeking}
      onMoveToZone={(id, zone) => {
        if (isInstanceSurface(id)) moveInstanceSurfaceToZone(id, zone);
        else moveSurfaceToZone(id, zone);
      }}
      onMoveToLeftRail={parkSurfaceOnLeftRail}
      orderNumber={orderNumber}
      showOrderNumber={showOrderNumber}
    />
  );
}

interface Props {
  /** The rail's visible surfaces in the user's saved order. */
  panels: ReadonlyArray<SidebarPanelDef>;
  /** Activating an icon: toggle the surface's zone open/closed. */
  onTogglePanel: (id: string) => void;
  /** The full surface registry (reorder works on the sorted set). */
  registry?: ReadonlyArray<SidebarPanelDef>;
  savedOrder?: readonly string[];
  onReorder?: (order: string[]) => void;
  footer?: React.ReactNode;
  showOrderNumbers?: boolean;
  onHoverPanel?: (id: string, pointerType: string) => void;
  onLeavePanel?: () => void;
  peekedSurfaceId?: string | null;
  /**
   * The shell's narrow viewport: the rail hides entirely — its surfaces
   * join the shell's bottom bar as pills (`MinimizedPanels`) and the foot
   * controls stay reachable at the shell's end-top corner.
   */
  narrow?: boolean;
  children?: React.ReactNode;
}

/**
 * Narrow: one rail surface as a pill in the shell's bottom bar. Renders
 * nothing itself — the bar owns the chrome; tapping the pill runs the same
 * toggle the rail icon would (the controller resolves it to the overlay
 * drawer in narrow).
 */
function NarrowSurfacePill({
  panel,
  badgeCount,
  onToggle,
}: {
  panel: SidebarPanelDef;
  badgeCount: number | null;
  onToggle: (id: string) => void;
}) {
  const restore = useCallback(() => onToggle(panel.id), [onToggle, panel.id]);
  const label =
    badgeCount != null && badgeCount > 0
      ? `${panel.label} (${badgeCount > 99 ? "99+" : badgeCount})`
      : panel.label;
  useMinimizedPanel(`surface:${panel.id}`, {
    label,
    icon: panel.icon,
    restore,
  });
  return null;
}

/**
 * Rail adapter (task 5.2): the store-owned lit set, the git badge, the saved
 * order/reorder, and the zone-drag handoff ride behind the kit's controlled
 * `DockContextRail` callbacks. The DnD sensors, reorder math, tooltips, and
 * arrow-key navigation are the kit rail's own chrome.
 */
export function ContextPanelRail({
  panels,
  onTogglePanel,
  registry,
  savedOrder,
  onReorder,
  footer,
  showOrderNumbers = false,
  onHoverPanel,
  onLeavePanel,
  peekedSurfaceId = null,
  narrow = false,
  children,
}: Props) {
  const lit = useSurfaceZones(useShallow(litSurfaces));

  // The rail's always-mounted git subscriber: one shared store drives both this
  // badge and the Info panel's count row.
  const gitSnapshot = useSharedGitRepository();
  const changedCount =
    gitSnapshot.status === "ready"
      ? gitSnapshot.data.changes.entries.length
      : 0;

  const floatingZones = useFloatingZones();
  const setFloated = floatingZones.setFloated;

  // A popped-out panel's icon leaves the strip for the shell's bottom bar
  // (`MinimizedPanels`): its floating-layer card registers the pill for as long
  // as the pop-out holds, so the rail must not offer a second seat for it.
  const railPanels = useMemo(() => {
    const floatedIds = new Set<string>(Object.keys(floatingZones.floated));
    return panels.filter((panel) => !floatedIds.has(panel.id));
  }, [panels, floatingZones.floated]);

  // The move menu's "current zone" per surface, resolved live through a
  // shallow projection: the rail re-renders only when a surface's zone really
  // changes, so the menu (inside each kit item) never shows a stale zone.
  const currentZoneById = useSurfaceZones(
    useShallow((state) => {
      const zones: Record<string, SurfaceZone> = {};
      for (const panel of railPanels) {
        zones[panel.id] = zoneOfSurface(state, panel.id);
      }
      return zones;
    }),
  );

  const zoneGestureRef = useRef<ZoneDragGesture | null>(null);
  useEffect(() => () => zoneGestureRef.current?.cancel(), []);

  const handleReorder = useCallback(
    (activeId: string, overId: string) => {
      if (!onReorder) return;
      const ordered = sortRightPanels(
        registry ?? panels,
        savedOrder ?? panels.map((p) => p.id),
      );
      const ids = ordered.map((p) => p.id);
      const from = ids.indexOf(activeId);
      const to = ids.indexOf(overId);
      if (from === -1 || to === -1) return;
      onReorder(moveElement(ids, from, to));
    },
    [onReorder, panels, registry, savedOrder],
  );

  const handleZoneDragStart = useCallback(
    ({ id, label }: { id: string; label: string }, railEdge: number) => {
      // Narrow: the drag stays an in-row reorder — the overlay layout has no
      // zones to drop into.
      if (narrow) return;
      zoneGestureRef.current?.cancel();
      zoneGestureRef.current = startZoneDragGesture(
        {
          surfaceId: id,
          label,
          from: zoneOfSurface(getSurfaceZonesState(), id),
          // Instance surfaces move per instance; a further terminal dropped
          // here joins the zone's strip as a tab. The float target sends an
          // instance surface to the floating zone; a panel floats its zone.
          // Only a panel may also leave the zones for the left rail.
          hosts: isInstanceSurface(id)
            ? ZONED_DROP_TARGETS
            : [...ZONED_DROP_TARGETS, "left-rail"],
          onDrop: (target) => {
            if (target === "left-rail") {
              parkSurfaceOnLeftRail(id);
              return;
            }
            if (target === "float") {
              floatSurface(id, setFloated);
              return;
            }
            if (target !== "right" && target !== "bottom") return;
            if (isInstanceSurface(id)) {
              moveInstanceSurfaceToZone(id, target);
            } else {
              moveSurfaceToZone(id, target);
            }
          },
        },
        (point) => point.x < railEdge - 16,
      );
    },
    [narrow, setFloated],
  );

  const endZoneDrag = useCallback(() => {
    const gesture = zoneGestureRef.current;
    zoneGestureRef.current = null;
    return gesture?.finish() ?? false;
  }, []);

  const cancelZoneDrag = useCallback(() => {
    zoneGestureRef.current?.cancel();
    zoneGestureRef.current = null;
  }, []);

  const handleMoveToZone = useCallback((id: string, zone: DockZone) => {
    if (isInstanceSurface(id)) moveInstanceSurfaceToZone(id, zone);
    else moveSurfaceToZone(id, zone);
  }, []);

  const items = railPanels.map((panel) => {
    const badge = computeRailBadge(panel, lit, changedCount);
    return {
      id: panel.id,
      label: panel.label,
      description: panel.description,
      icon: panel.icon,
      currentZone: currentZoneById[panel.id] ?? null,
      moveDestinations: moveDestinationsOf(panel.id),
      badge:
        badge.badgeCount != null && badge.badgeCount > 0
          ? {
              count: badge.badgeCount,
              ariaLabel: badge.badgeAriaLabel ?? panel.label,
              description: badge.badgeDescription ?? "",
            }
          : null,
    };
  });

  // Narrow: no rail at all — every surface becomes a bottom-bar pill, and
  // the foot controls (new terminal, settings, theme) keep a seat at the
  // shell's end-top corner, opposite the hamburger.
  if (narrow) {
    return (
      <>
        {railPanels.map((panel) => (
          <NarrowSurfacePill
            key={panel.id}
            panel={panel}
            badgeCount={computeRailBadge(panel, lit, changedCount).badgeCount}
            onToggle={onTogglePanel}
          />
        ))}
        {footer ? <div className="ttyd-narrow-actions">{footer}</div> : null}
        {children}
      </>
    );
  }

  return (
    <DockContextRail
      narrow={narrow}
      items={items}
      litIds={lit}
      onToggle={onTogglePanel}
      onReorderItem={onReorder ? handleReorder : undefined}
      onZoneDragStart={handleZoneDragStart}
      onZoneDragEnd={endZoneDrag}
      onZoneDragCancel={cancelZoneDrag}
      onMoveToZone={handleMoveToZone}
      onMoveToLeftRail={parkSurfaceOnLeftRail}
      footer={footer}
      showOrderNumbers={showOrderNumbers}
      onHoverItem={onHoverPanel}
      onLeaveItems={onLeavePanel}
      peekedId={peekedSurfaceId}
    >
      {children}
    </DockContextRail>
  );
}
