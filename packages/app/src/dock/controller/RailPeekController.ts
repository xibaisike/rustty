import { useCallback, useEffect, useMemo, useRef } from "react";
import { useStore } from "zustand";
import { isHeldOpen, isPortalledPopup } from "@ttyx/ui-kit";
import { prefersReducedMotion } from "../layoutAnimation";
import {
  RAIL_PEEK_ANIMATION_MS,
  type RailPeekEntry,
  RailPeekModel,
  type RailPeekPhase,
} from "../models/RailPeekModel";
import { getSurfaceZonesState, zoneOfSurface } from "./SurfaceZonesController";

export type { RailPeekEntry, RailPeekPhase };

export interface RailPeek {
  /** The live preview; `null` while nothing floats over the work area. */
  peek: RailPeekEntry | null;
  /** Slide duration; zero with reduced motion. */
  animationMs: number;
  overlayRef: React.RefObject<HTMLElement | null>;
  /** A rail icon's pointer entering it: starts the dwell for that surface. */
  onHoverPanel: (surfaceId: string, pointerType: string) => void;
  /** That icon's pointer leaving it. */
  onLeavePanel: () => void;
  /** The floating card's own hover and slide-end handlers. */
  panelHandlers: {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onAnimationEnd: (event: React.AnimationEvent) => void;
  };
  /** Put the preview away at once: a real zone change, a drag, or Escape. */
  dismiss: () => void;
}

interface Options {
  /** The shell's rule: the setting on, and a layout wide enough for the rail. */
  enabled: boolean;
  /**
   * Whether the hovered surface may preview at all. Consulted when the dwell
   * lands, so a zone that opened under the pointer during the dwell wins.
   */
  canPeek: (surfaceId: string) => boolean;
}

/**
 * Controller — previews the surface under a hovered rail icon, floating over
 * the work area without resizing it (context-panel-rail: "Rail hover
 * preview"). The only module importing both the RailPeekModel and React: it
 * instantiates the model, subscribes its store, and wires the DOM and
 * cross-model seams to the model's actions — the pointer events' type, the
 * document-level Escape / outside-press / pointer-left-window listeners, the
 * overlay element the hold-open guards read, the reduced-motion slide
 * duration, and the zone read against the shared zone model. The caller's
 * `canPeek` composes the panel registry with the zone model; the model
 * consults it when the dwell lands.
 *
 * Ownership: one shared, lazily created app-wide singleton — the preview is
 * a single hover affordance of the one shell chrome (the DockShell mounts
 * once), so the state machine and its timers outlive any mount. The seams
 * that are per-mount (the overlay element the hold-open guards read, the
 * caller's `canPeek` composition) are registered for the life of the mount.
 * The first mount's creation args win, which is safe for the single shell;
 * tests reset the model explicitly.
 */
let sharedModel: RailPeekModel | undefined;

export function getSharedRailPeekModel(init: {
  enabled: boolean;
  animationMs: number;
}): RailPeekModel {
  sharedModel ??
    (() => {
      sharedModel = new RailPeekModel({
        ...init,
        // The zone read crosses into the zone model — wired here, so the model
        // never reads another model itself.
        resolveZone: (surfaceId) =>
          zoneOfSurface(getSurfaceZonesState(), surfaceId),
      });
      window.__dev_models?.set("railPeek", sharedModel);
      return sharedModel;
    })();

  return sharedModel;
}

/** Drop the singleton (for testing): the next access re-creates a clean model. */
export function resetRailPeekForTests(): void {
  sharedModel?.dispose();
  sharedModel = undefined;
}

/**
 * The shell's peek subscription and wiring over the shared model: subscribes
 * the store, registers this mount's seams, keeps the shell's rule
 * (`enabled`) flowing into the model, and runs the document-level dismissal
 * listeners while a card is on screen.
 */
export function useRailPeekController({ enabled, canPeek }: Options): RailPeek {
  const overlayRef = useRef<HTMLElement | null>(null);
  // The gate rides a ref so the dwell timer consults the caller's latest
  // closure rather than the one from the mount render.
  const canPeekRef = useRef(canPeek);
  canPeekRef.current = canPeek;
  // Reduced motion is the DOM fact the controller resolves; the slide
  // duration is then static for the model's life.
  const model = getSharedRailPeekModel({
    enabled,
    animationMs: prefersReducedMotion() ? 0 : RAIL_PEEK_ANIMATION_MS,
  });
  // The per-mount seams are registered for the life of the mount, not the
  // model's: the overlay element the hold-open guards read, and the gate.
  useEffect(
    () => model.registerHeldOpen(() => isHeldOpen(overlayRef.current)),
    [model],
  );
  useEffect(
    () => model.registerCanPeek((surfaceId) => canPeekRef.current(surfaceId)),
    [model],
  );
  // The shell's rule joined after mount (the setting toggled, the layout
  // went narrow): the model ends any live preview at once.
  useEffect(() => {
    model.setEnabled(enabled);
  }, [model, enabled]);

  const { peek } = useStore(model.store);
  // Render-time projection of the rule, so a card never paints during the
  // render that disabled it (the model's own reset lands in the effect).
  const shown = enabled ? peek : null;

  // Escape, a click elsewhere, or a pointer that leaves the window puts the
  // card away; a control the reader opened inside it holds it open.
  useEffect(() => {
    if (shown === null || shown.phase !== "in") return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (overlayRef.current?.contains(target) || isPortalledPopup(target)) {
        return;
      }
      model.dismiss();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (isHeldOpen(overlayRef.current)) return;
      model.dismiss();
    };
    const handlePointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) model.pointerLeft();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerout", handlePointerOut);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerout", handlePointerOut);
    };
  }, [model, shown]);

  const onHoverPanel = useCallback(
    (surfaceId: string, pointerType: string) => {
      // Only a mouse previews: a touch or pen press is a click, and a click
      // docks the panel for real.
      if (pointerType !== "mouse") return;
      model.hovered(surfaceId);
    },
    [model],
  );

  const onLeavePanel = useCallback(() => model.iconLeft(), [model]);

  const dismiss = useCallback(() => model.dismiss(), [model]);

  const panelHandlers = useMemo<RailPeek["panelHandlers"]>(
    () => ({
      onPointerEnter: () => model.cardEntered(),
      onPointerLeave: () => model.pointerLeft(),
      onAnimationEnd: () => model.slideEnded(),
    }),
    [model],
  );

  return {
    peek: shown,
    animationMs: model.animationMs,
    overlayRef,
    onHoverPanel,
    onLeavePanel,
    panelHandlers,
    dismiss,
  };
}
