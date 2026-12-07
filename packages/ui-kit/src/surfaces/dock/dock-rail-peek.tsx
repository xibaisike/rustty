// derived from: ttyx/packages/app/src/dock/components/rail/RailPeekPanel.tsx @ 15aff70
// Adaptations: the model, panel registry, and zone-store reads leave as
// controlled props (design D1 of extract-dock-layout-into-ui-kit); the slide
// choreography stays the card's own, timed by the caller's animation budget.
// provenance: extract-dock-layout-into-ui-kit (openspec)
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
} from "react";
import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import {
  ZONE_DEFAULT_HEIGHT,
  ZONE_DEFAULT_WIDTH,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "./dock-zone-frame";
import type { DockZone } from "./types";

/**
 * The rail's hover preview card: the previewed surface's panel floated over
 * the work area at the edge of the zone it lives in, sized the way the user
 * resized that surface — but drawn outside the zone frames, so the work area
 * never resizes, no zone state changes, and nothing refits.
 *
 * Controlled: the caller owns the preview state machine (phase, dismiss,
 * hover choreography) and the surface's remembered size; the card owns its
 * own geometry and slide.
 */

const PEEK_SIZE_VARIABLE: string = "--ttyd-rail-peek-size";

export interface DockRailPeekProps {
  /** Which of the three edges this card belongs to. */
  zone: DockZone;
  /** The previewed surface, for the card's data hooks. */
  surfaceId: string;
  /** The slide phase the caller's state machine reports. */
  phase: "in" | "out";
  /** Slide duration; zero with reduced motion. */
  animationMs: number;
  /** The card node, for the caller's hold-open guards. */
  overlayRef: RefObject<HTMLElement | null>;
  /** The header's accessible label: `${label} preview` today. */
  ariaLabel: string;
  /** The surface's icon and label, rendered in the header. */
  title: ReactNode;
  /** The surface's previewable content. */
  children: ReactNode;
  /** The size the user gave this surface, by the caller's state. */
  rememberedSize: { width: number | null; height: number | null };
  /** The preview's own toolbar slot mount, for the caller's registry. */
  onHeaderSlotMount?: (element: HTMLDivElement | null) => void;
  onDismiss: () => void;
  onPointerEnter: () => void;
  onPointerLeave: () => void;
  onAnimationEnd: (event: React.AnimationEvent) => void;
}

export function DockRailPeek({
  zone,
  surfaceId,
  phase,
  animationMs,
  overlayRef,
  ariaLabel,
  title,
  children,
  rememberedSize,
  onHeaderSlotMount,
  onDismiss,
  onPointerEnter,
  onPointerLeave,
  onAnimationEnd,
}: DockRailPeekProps): ReactNode {
  const strings = useUiKitStrings();

  // The slide's end is followed on the card node itself: where an engine (or
  // test environment) lacks CSS animations, React never registers animation
  // events and the prop-level handler stays dead.
  useEffect(() => {
    const element = overlayRef.current;
    if (!element) return undefined;
    const handler = (event: Event) => {
      if (event.target !== element) return;
      onAnimationEnd({
        target: element,
        currentTarget: element,
      } as unknown as React.AnimationEvent);
    };
    element.addEventListener("animationend", handler);
    return () => element.removeEventListener("animationend", handler);
  }, [overlayRef, onAnimationEnd]);

  const isVertical = zone === "bottom";
  const size = isVertical
    ? Math.max(rememberedSize.height ?? ZONE_DEFAULT_HEIGHT, ZONE_MIN_HEIGHT)
    : Math.max(rememberedSize.width ?? ZONE_DEFAULT_WIDTH, ZONE_MIN_WIDTH);

  const style: CSSProperties = {
    [PEEK_SIZE_VARIABLE]: `${size}px`,
    animation:
      animationMs > 0
        ? `ttyd-rail-peek-${phase} ${animationMs}ms ease-out forwards`
        : undefined,
  };

  return (
    <aside
      ref={overlayRef}
      data-rail-peek=""
      data-rail-peek-zone={zone}
      data-rail-peek-surface={surfaceId}
      data-rail-peek-phase={phase}
      aria-label={ariaLabel}
      className={`ttyd-rail-peek ttyd-rail-peek--${zone}`}
      style={style}
      // The card leaving is on its way out: interactive for nothing, and out
      // of the accessibility tree, until it is gone.
      inert={phase === "out" || undefined}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onAnimationEnd={onAnimationEnd}
    >
      <div className="ttyd-zone__litcard oc-glass-floating">
        <header className="ttyd-zone__header">
          <div className="ttyd-zone__title">{title}</div>
          <div ref={onHeaderSlotMount} className="ttyd-zone__toolbar" />
          <div className="ttyd-zone__actions">
            <button
              type="button"
              className="ttyd-zone__action"
              onClick={onDismiss}
              title={strings.dock.closePreview}
              aria-label={strings.dock.closePreview}
            >
              <Icon name="close" />
            </button>
          </div>
        </header>
        <div className="ttyd-zone__body">{children}</div>
      </div>
    </aside>
  );
}
