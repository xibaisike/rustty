// derived from: ttyx/packages/app/src/dock/models/SidebarPeekModel.ts @ 15aff70
// and ttyx/packages/app/src/dock/controller/SidebarPeekController.ts @ 15aff70
// Adaptations: the zustand vanilla store becomes React state inside the hook,
// and the app's shared singleton becomes per-mount state (the shell mounts the
// peek once). The DOM guards resolve through ./dock-peek-guards. The state
// machine, its leave grace, and the document-level dismissal listeners are
// unchanged.
// provenance: extract-dock-layout-into-ui-kit (openspec)

import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
} from "react";
import { prefersReducedMotion } from "../../lib/layout-animation";
import { isHeldOpen, isPortalledPopup } from "./dock-peek-guards";

/** How long the pointer may be away before the sidebar slides back. */
const PEEK_LEAVE_MS = 300;

/**
 * `in` while the collapsed sidebar is shown over the work area, `out` while
 * it slides back, `false` when it is away.
 */
export type DockSidebarPeekState = false | "in" | "out";

/** The collapsed-sidebar peek the `DockSidebar` renders from. */
export interface DockSidebarPeek {
  state: DockSidebarPeekState;
  /** The slide duration, already zeroed for reduced motion. */
  animationMs: number;
  /** The overlay element the hold-open guards read and the slide-end listener
   * attaches to (the sidebar renders this ref on its floating aside). */
  overlayRef: RefObject<HTMLElement | null>;
  /** The sidebar toggle's pointer handlers. */
  triggerHandlers: {
    onPointerEnter: (event: ReactPointerEvent) => void;
    onPointerLeave: () => void;
  };
  /** The floating sidebar's own pointer and slide-end handlers. */
  overlayHandlers: {
    onPointerEnter: () => void;
    onPointerLeave: () => void;
    onAnimationEnd: (event: React.AnimationEvent) => void;
  };
}

/**
 * The collapsed session sidebar's hover peek: a mouse on the sidebar's toggle
 * floats it over the work area, and the pointer leaving slides it back after
 * a grace. The peek holds itself open while the reader is busy with something
 * it started inside (a portalled popup, or a field keeping focus), and Escape
 * or an outside press puts it away at once.
 *
 * Controlled on the same seam as the rest of the dock surface: the shell's
 * rule (`enabled`) and the slide duration arrive as arguments; everything the
 * `DockSidebar` needs to render the floating aside comes back from the hook.
 */
export function useDockSidebarPeek({
  enabled,
  layoutAnimationMs,
}: {
  /** The shell's rule: a wide layout, and the sidebar collapsed. */
  enabled: boolean;
  /** The slide duration before the reduced-motion resolution. */
  layoutAnimationMs: number;
}): DockSidebarPeek {
  const overlayRef = useRef<HTMLElement | null>(null);

  // Reduced motion is the DOM fact resolved here; the slide duration is then
  // static for the mount's life.
  const animationMs = prefersReducedMotion() ? 0 : layoutAnimationMs;
  const animated = animationMs > 0;

  const [state, setReactState] = useState<DockSidebarPeekState>(false);
  const stateRef = useRef<DockSidebarPeekState>(false);
  const enabledRef = useRef(enabled);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** Commit a state change once (guards the no-op transitions, like the model). */
  const commit = (next: DockSidebarPeekState): void => {
    if (stateRef.current === next) return;
    stateRef.current = next;
    setReactState(next);
  };

  const clearLeave = (): void => {
    if (leaveTimerRef.current !== null) {
      clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
  };

  const hide = (): void => {
    clearLeave();
    // With a slide to see, "in" leaves visibly and the slide's end removes
    // it; without one (or already leaving) it is simply gone.
    const next: DockSidebarPeekState =
      stateRef.current === "in" && animated ? "out" : false;
    commit(next);
  };

  const scheduleHide = (): void => {
    clearLeave();
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      // The reader is still busy with something the peek started (a popup
      // menu, a focused field): it holds the peek open — check again after
      // another grace.
      if (isHeldOpen(overlayRef.current)) {
        scheduleHide();
        return;
      }
      hide();
    }, PEEK_LEAVE_MS);
  };

  const show = (): void => {
    if (!enabledRef.current) return;
    clearLeave();
    commit("in");
  };

  const pointerLeft = (): void => {
    if (stateRef.current !== "in") return;
    scheduleHide();
  };

  const overlayEntered = (): void => {
    clearLeave();
    commit("in");
  };

  const slideEnded = (): void => {
    if (stateRef.current === "out") {
      commit(false);
    }
  };

  // The shell's rule joined on change: going off ends a live peek at once.
  useEffect(() => {
    enabledRef.current = enabled;
    if (enabled) return;
    clearLeave();
    commit(false);
  }, [enabled]);

  // Drop the pending leave timer when the mount goes away.
  useEffect(() => clearLeave, []);

  // Render-time projection of the rule, so a peek never paints during the
  // render that disabled it.
  const shown: DockSidebarPeekState = enabled ? state : false;

  // A click outside the sidebar and its popups, or Escape, puts it away
  // without waiting for the pointer to leave.
  useEffect(() => {
    if (shown !== "in") return undefined;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (overlayRef.current?.contains(target) || isPortalledPopup(target)) {
        return;
      }
      hide();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (isHeldOpen(overlayRef.current)) return;
      hide();
    };
    // A pointer that leaves the window from the trigger or sidebar has no
    // element to receive pointerleave, so observe it at the document level.
    const handlePointerOut = (event: PointerEvent) => {
      if (event.relatedTarget === null) pointerLeft();
    };
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("pointerout", handlePointerOut);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("pointerout", handlePointerOut);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the handlers
    // read refs only; the listeners follow the peek's phase, not identities.
  }, [shown]);

  return {
    state: shown,
    animationMs,
    overlayRef,
    triggerHandlers: {
      onPointerEnter: (event) => {
        // Only a mouse peeks: a touch or pen press is a click.
        if (event.pointerType !== "mouse") return;
        show();
      },
      onPointerLeave: () => pointerLeft(),
    },
    overlayHandlers: {
      onPointerEnter: () => overlayEntered(),
      onPointerLeave: () => pointerLeft(),
      onAnimationEnd: (event) => {
        if (event.target !== event.currentTarget) return;
        slideEnded();
      },
    },
  };
}