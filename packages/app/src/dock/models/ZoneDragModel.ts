import { createStore, type StoreApi } from "zustand/vanilla";
import type { ZoneDropTarget, ZoneRect } from "../zone/zoneDropTargets";
import type { PaneHost } from "../zone/zoneHosts";

/**
 * Model — the transient zone-drag gesture state (port of the reference
 * `zoneDrag`): the drag being offered (with its measured targets/frames) and
 * the host currently hovered.
 *
 * Plain class, no React import, no DOM: measuring the workspace geometry,
 * hit-testing the pointer, and the default drop action all live in the
 * controller (`controller/ZoneDragController`); this model only holds the
 * gesture facts — in a zustand vanilla store — and notifies on real changes.
 */

export type HostRects = Partial<Record<ZoneDropTarget, ZoneRect>>;

export type ActiveZoneDrag = {
  surfaceId: string;
  label: string;
  /** Where the dragged thing lives now. */
  from: PaneHost;
  /**
   * The targets this drag may drop into: the zones plus the float card for
   * rail icons, all four hosts plus the float card for tab drags. Defaults
   * to the zones plus the float card.
   */
  hosts?: readonly ZoneDropTarget[];
  /**
   * Drop action override. Multi-instance surfaces move per tab (the zone
   * model's `homeInstance`), which is the source's business, not this
   * gesture's; when it is set the drop runs it instead of the controller's
   * default `moveSurfaceToZone`.
   */
  onDrop?: (target: ZoneDropTarget) => void;
  targets: HostRects;
  /** Where each target is drawn: the open zone's card, else its area inset like a card. */
  frames: HostRects;
};

export type ZoneDragSnapshot = {
  drag: ActiveZoneDrag | null;
  hovered: ZoneDropTarget | null;
};

export class ZoneDragModel {
  /** The zustand vanilla store: the state plus its notification plumbing. */
  readonly store: StoreApi<ZoneDragSnapshot>;

  constructor() {
    this.store = createStore<ZoneDragSnapshot>(() => ({
      drag: null,
      hovered: null,
    }));
  }

  /** Shows the drop targets for a fully measured drag. */
  begin = (drag: ActiveZoneDrag): void => {
    this.store.setState({ drag, hovered: null });
  };

  /** The pointer moved: only a hovered-target change is a state change. */
  setHovered = (host: ZoneDropTarget | null): void => {
    const { drag, hovered } = this.store.getState();
    if (drag === null || host === hovered) return;
    this.store.setState({ hovered: host });
  };

  /** The gesture went away without a drop; a no-op while nothing drags. */
  cancel = (): void => {
    if (this.store.getState().drag !== null) {
      this.store.setState({ drag: null, hovered: null });
    }
  };

  /**
   * The gesture ends: the state always clears and always notifies (matching
   * the pre-MVC `finishZoneDrag`, which published even with no drag — the
   * fresh patch object is never identical to the state, so zustand always
   * publishes the merge), and the prior state rides back so the controller
   * can run the drop afterwards — subscribers see the cleared targets before
   * the layout moves.
   */
  end = (): ZoneDragSnapshot => {
    const prior = this.store.getState();
    this.store.setState({ drag: null, hovered: null });
    return prior;
  };
}
