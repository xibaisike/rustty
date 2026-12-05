// The minimize gesture's visual half: when a zone frame minimizes into the
// shell's bottom bar, a ghost of its card flies from the card's box to the
// pill the minimized state registers, morphing into it while the real card
// collapses/fades underneath. The ghost is a one-shot clone (canvas bitmaps
// copied) so the live pane — terminals included — never leaves its mount.
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { prefersReducedMotion } from "../../lib/layout-animation";

/** The flight's own duration; the layout collapse underneath stays at the
 * kit's layout-animation duration. */
const FLIGHT_MS = 260;
/** Accelerating toward the bar, like a window diving into its dock. */
const FLIGHT_EASING = "cubic-bezier(0.5, 0, 0.8, 0.4)";
/** The pill mounts an effect pass after the minimize commit; wait a few
 * frames for it before falling back to the bar's resting place. */
const PILL_WAIT_FRAMES = 12;
/** Below the bar (55) so the ghost slides into it, above the cards (50/51). */
const GHOST_Z_INDEX = "54";

interface MinimizeFlight {
  ghost: HTMLElement;
  card: HTMLElement;
  animation: Animation | null;
  pollFrame: number | null;
}

/** Copies each live canvas's current bitmap onto its cloned twin: a cloned
 * canvas element starts blank, and a terminal's pixels are its whole body. */
const copyCanvasBitmaps = (card: HTMLElement, ghost: HTMLElement): void => {
  const sources = card.querySelectorAll("canvas");
  const copies = ghost.querySelectorAll("canvas");
  sources.forEach((source, index) => {
    const copy = copies[index];
    if (!copy || source.width === 0 || source.height === 0) return;
    copy.width = source.width;
    copy.height = source.height;
    try {
      copy.getContext("2d")?.drawImage(source, 0, 0);
    } catch {
      // A context the clone cannot read (or a tainted canvas) stays blank;
      // the flight still carries the card's chrome and surface.
    }
  });
};

const buildGhost = (card: HTMLElement, rect: DOMRect): HTMLElement => {
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.removeAttribute("id");
  ghost.querySelectorAll("[id]").forEach((node) => {
    node.removeAttribute("id");
  });
  ghost.setAttribute("aria-hidden", "true");
  ghost.setAttribute("inert", "");
  ghost.dataset.minimizeFlight = "";
  // The clone keeps the card's classes (surface, border, shadow) but its box
  // becomes the measured viewport rect: inline sizes reference zone variables
  // the ghost no longer inherits, and its own transitions must not trail the
  // flight.
  ghost.style.position = "fixed";
  ghost.style.left = `${rect.left}px`;
  ghost.style.top = `${rect.top}px`;
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  ghost.style.maxWidth = "none";
  ghost.style.maxHeight = "none";
  ghost.style.margin = "0";
  ghost.style.transition = "none";
  ghost.style.transformOrigin = "0 0";
  ghost.style.pointerEvents = "none";
  ghost.style.zIndex = GHOST_Z_INDEX;
  ghost.style.willChange = "transform, opacity";
  copyCanvasBitmaps(card, ghost);
  return ghost;
};

/** The pill's receive beat once the ghost lands. */
const popPill = (pill: HTMLElement): void => {
  if (typeof pill.animate !== "function") return;
  pill.animate(
    [
      { transform: "scale(1)" },
      { transform: "scale(1.14)", offset: 0.35 },
      { transform: "scale(1)" },
    ],
    { duration: 240, easing: "ease-out" },
  );
};

/**
 * The frame's minimize flight: `begin()` snapshots the card (bind `cardRef`
 * to the `data-zone-card` element) and sends the ghost to the pill named by
 * `pillKey` once the minimized state registers it. While `minimized` holds,
 * the real card stays hidden under the flight; restoring or unmounting ends
 * the flight and gives the card back. Reduced motion, a missing WAAPI, or an
 * unmeasurable card keep the plain collapse/fade.
 */
export function useMinimizeFlight(
  pillKey: string,
  minimized: boolean,
): {
  cardRef: RefObject<HTMLDivElement | null>;
  begin: () => void;
} {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const flightRef = useRef<MinimizeFlight | null>(null);

  const end = useCallback(() => {
    const flight = flightRef.current;
    if (!flight) return;
    flightRef.current = null;
    if (flight.pollFrame !== null) {
      cancelAnimationFrame(flight.pollFrame);
    }
    flight.animation?.cancel();
    flight.ghost.remove();
    flight.card.style.visibility = "";
  }, []);

  const begin = useCallback(() => {
    const card = cardRef.current;
    if (!card || flightRef.current || prefersReducedMotion()) return;
    if (typeof Element.prototype.animate !== "function") return;
    const rect = card.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) return;

    const ghost = buildGhost(card, rect);
    // Inside the shell so the ghost keeps the theme's tokens; the shell does
    // not establish a containing block (the floating cards are fixed in it).
    (card.closest(".ttyd-shell") ?? document.body).appendChild(ghost);
    // The ghost carries the card's image from here; the real one must not
    // show a second copy while it collapses or fades.
    card.style.visibility = "hidden";
    const flight: MinimizeFlight = {
      ghost,
      card,
      animation: null,
      pollFrame: null,
    };
    flightRef.current = flight;

    const launch = (target: {
      left: number;
      top: number;
      width: number;
      height: number;
    }) => {
      const dx = target.left - rect.left;
      const dy = target.top - rect.top;
      const sx = Math.max(target.width / rect.width, 0.02);
      const sy = Math.max(target.height / rect.height, 0.02);
      flight.animation = ghost.animate(
        [
          { transform: "translate(0px, 0px) scale(1, 1)", opacity: 1 },
          { opacity: 0.9, offset: 0.75 },
          {
            transform: `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`,
            opacity: 0,
          },
        ],
        { duration: FLIGHT_MS, easing: FLIGHT_EASING, fill: "forwards" },
      );
      flight.animation.onfinish = () => {
        if (flightRef.current !== flight) return;
        end();
        const pill = document.querySelector<HTMLElement>(
          `[data-floating-pill="${CSS.escape(pillKey)}"]`,
        );
        if (pill) popPill(pill);
      };
    };

    let waited = 0;
    const seek = () => {
      if (flightRef.current !== flight) return;
      flight.pollFrame = null;
      const pill = document.querySelector<HTMLElement>(
        `[data-floating-pill="${CSS.escape(pillKey)}"]`,
      );
      if (pill) {
        launch(pill.getBoundingClientRect());
        return;
      }
      waited += 1;
      if (waited >= PILL_WAIT_FRAMES) {
        // No pill appeared (the caller registered none): dive to where the
        // bar rests and dissolve there.
        launch({
          left: window.innerWidth / 2 - 50,
          top: window.innerHeight - 42,
          width: 100,
          height: 28,
        });
        return;
      }
      flight.pollFrame = requestAnimationFrame(seek);
    };
    flight.pollFrame = requestAnimationFrame(seek);
  }, [end, pillKey]);

  // Restoring mid-flight cancels it and brings the real card back at once;
  // leaving the tree takes the ghost with it.
  useEffect(() => {
    if (!minimized) end();
  }, [end, minimized]);
  useEffect(() => end, [end]);

  return { cardRef, begin };
}
