import { createStore, type StoreApi } from "zustand/vanilla";
import type { SurfaceZone } from "../zone/zoneHosts";

/**
 * Model — the context rail's hover preview (context-panel-rail: "Rail hover
 * preview"): a mouse resting on a rail icon floats that surface's panel over
 * the work area after a dwell, and the pointer leaving slides the card back
 * after a grace. The card holds itself open while the reader is busy with
 * something inside it, and a real zone change, Escape, or an outside press
 * puts it away at once.
 *
 * Deliberately not in the zone store: every `surfaceZonesStore` commit
 * persists and re-settles the layout, so hovering through the store would
 * write a new panel selection per hover and destroy the one the user
 * actually made. This state is transient by design — a preview shows a
 * panel, it never selects one.
 *
 * Plain class, no React import, no DOM: the pointer events, the
 * document-level dismissal listeners, the overlay element the hold-open
 * guards read, and the reads across the panel registry and the zone model
 * all live in `controller/RailPeekController`; this model owns only the
 * preview state machine and its dwell/leave timers.
 *
 * Ownership: one shared, lazily created app-wide singleton
 * (`getSharedRailPeekModel` in the controller) — the preview is a single
 * hover affordance of the one shell chrome, so the state machine and its
 * timers are mount-independent, and the per-mount seams (the overlay the
 * guards read, the registry-composing gate) are registered while a shell
 * is mounted rather than baked in at construction.
 */

/** How long the pointer must rest on an icon before the panel floats in. */
const RAIL_PEEK_DWELL_MS = 400;

/** How long the pointer may be away from the card before it slides back. */
const RAIL_PEEK_LEAVE_MS = 300;

/**
 * How long the card takes to slide in or out. The controller zeroes it for
 * reduced motion — a DOM fact the model never reads.
 */
export const RAIL_PEEK_ANIMATION_MS = 180;

export type RailPeekPhase = "in" | "out";

/** The surface being previewed, the zone it floats at, and which way it moves. */
export interface RailPeekEntry {
  surfaceId: string;
  zone: SurfaceZone;
  phase: RailPeekPhase;
}

export interface RailPeekSnapshot {
  /** The live preview; `null` while nothing floats over the work area. */
  peek: RailPeekEntry | null;
}

export interface RailPeekInit {
  /** The shell's rule at creation: the setting on, and a wide layout. */
  enabled: boolean;
  /** The slide duration, already zeroed for reduced motion; static once created. */
  animationMs: number;
  /**
   * Controller seam: the zone the previewed surface floats at, resolved from
   * the zone store the moment the dwell lands — never written back.
   */
  resolveZone: (surfaceId: string) => SurfaceZone;
}

export class RailPeekModel {
  /** The zustand vanilla store: the state plus its notification plumbing. */
  readonly store: StoreApi<RailPeekSnapshot>;

  /** The slide duration; static once created, so kept out of the store. */
  readonly animationMs: number;

  readonly #resolveZone: (surfaceId: string) => SurfaceZone;
  #enabled: boolean;
  // The mounted shell's seams: the hold-open guards over its overlay, and
  // the registry-composing gate. With no shell mounted nothing is held open
  // and nothing previews.
  #heldOpen: () => boolean = () => false;
  #canPeek: (surfaceId: string) => boolean = () => false;
  #dwellTimer: ReturnType<typeof setTimeout> | null = null;
  #leaveTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(init: RailPeekInit) {
    this.#enabled = init.enabled;
    this.animationMs = init.animationMs;
    this.#resolveZone = init.resolveZone;
    this.store = createStore<RailPeekSnapshot>(() => ({ peek: null }));
  }

  /**
   * The mounted shell registers its hold-open seam (see peekGuards);
   * the returned unregister restores it on unmount. The model's life is
   * longer than any one mount — the seam is not.
   */
  registerHeldOpen = (heldOpen: () => boolean): (() => void) => {
    this.#heldOpen = heldOpen;
    return () => {
      this.#heldOpen = () => false;
    };
  };

  /**
   * The mounted shell registers the gate: whether the hovered surface may
   * preview at all. Consulted when the dwell lands, so a zone that opened
   * under the pointer during the dwell wins.
   */
  registerCanPeek = (canPeek: (surfaceId: string) => boolean): (() => void) => {
    this.#canPeek = canPeek;
    return () => {
      this.#canPeek = () => false;
    };
  };

  /**
   * A rail icon's pointer entered it (mouse only — the controller filtered):
   * start this surface's dwell. Coming back to the live card's own surface,
   * or crossing the gap while it slides away, reclaims it without waiting
   * out a fresh dwell.
   */
  hovered = (surfaceId: string): void => {
    if (!this.#enabled) return;
    this.#clearLeave();
    const current = this.store.getState().peek;
    if (current !== null && current.surfaceId === surfaceId) {
      if (current.phase === "out") {
        this.store.setState({ peek: { ...current, phase: "in" } });
      }
      return;
    }
    this.#clearDwell();
    this.#dwellTimer = setTimeout(() => {
      this.#dwellTimer = null;
      // The gate is consulted now, not when the pointer arrived: whatever
      // changed during the dwell wins.
      if (!this.#canPeek(surfaceId)) return;
      this.store.setState({
        peek: { surfaceId, zone: this.#resolveZone(surfaceId), phase: "in" },
      });
    }, RAIL_PEEK_DWELL_MS);
  };

  /** That icon's pointer left: no more dwell; a live card gets the grace. */
  iconLeft = (): void => {
    this.#clearDwell();
    if (this.store.getState().peek?.phase === "in") this.#scheduleHide();
  };

  /** The card's own pointer entered it: cancel the grace, pull back in. */
  cardEntered = (): void => {
    this.#clearLeave();
    this.#clearDwell();
    const current = this.store.getState().peek;
    if (current !== null && current.phase === "out") {
      this.store.setState({ peek: { ...current, phase: "in" } });
    }
  };

  /**
   * The pointer left the card, or the window itself (a pointer leaving the
   * window has no element to receive pointerleave).
   */
  pointerLeft = (): void => {
    if (this.store.getState().peek?.phase === "in") this.#scheduleHide();
  };

  /** The slide finished: a leaving card is gone. */
  slideEnded = (): void => {
    if (this.store.getState().peek?.phase === "out") {
      this.store.setState({ peek: null });
    }
  };

  /** Put the preview away at once: a real zone change, a drag, or Escape. */
  dismiss = (): void => {
    this.#clearDwell();
    this.#clearLeave();
    if (this.store.getState().peek !== null) {
      this.store.setState({ peek: null });
    }
  };

  /** The shell's rule changed; going off ends a live preview at once. */
  setEnabled = (enabled: boolean): void => {
    this.#enabled = enabled;
    if (!enabled) this.dismiss();
  };

  /** Drop the pending timers (the controller calls this on unmount). */
  dispose = (): void => {
    this.#clearDwell();
    this.#clearLeave();
  };

  #scheduleHide(): void {
    this.#clearLeave();
    this.#leaveTimer = setTimeout(() => {
      this.#leaveTimer = null;
      // The reader is still busy with something the card started: it holds
      // the card open — check again after another grace.
      if (this.#heldOpen()) {
        this.#scheduleHide();
        return;
      }
      // Without a slide to see the card is simply gone; with one it stays
      // mounted while it moves, and the slide's end removes it.
      if (this.animationMs === 0) {
        if (this.store.getState().peek !== null) {
          this.store.setState({ peek: null });
        }
        return;
      }
      const current = this.store.getState().peek;
      if (current !== null && current.phase === "in") {
        this.store.setState({ peek: { ...current, phase: "out" } });
      }
    }, RAIL_PEEK_LEAVE_MS);
  }

  #clearDwell(): void {
    if (this.#dwellTimer !== null) clearTimeout(this.#dwellTimer);
    this.#dwellTimer = null;
  }

  #clearLeave(): void {
    if (this.#leaveTimer !== null) clearTimeout(this.#leaveTimer);
    this.#leaveTimer = null;
  }
}
