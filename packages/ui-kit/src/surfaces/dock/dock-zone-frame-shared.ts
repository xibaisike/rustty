// derived from: ttyx/packages/app/src/dock/components/zone/ContextPanel.tsx @ 15aff70
// and ttyx/packages/app/src/dock/zone/zoneEscape.ts @ 15aff70
// Adaptations: split out of dock-zone-frame.tsx when the floating presentation
// moved to its own component; this is the contract both presentations share —
// the zone size bounds, the floating card's rect, and Escape closing.
// provenance: extract-dock-layout-into-ui-kit (openspec)
import type { KeyboardEvent as ReactKeyboardEvent } from "react";

export const ZONE_MIN_WIDTH = 320;
export const ZONE_DEFAULT_WIDTH = 360;
export const ZONE_MIN_HEIGHT = 160;
export const ZONE_DEFAULT_HEIGHT = 320;

/** A floating card's viewport geometry, in CSS pixels. */
export interface DockFloatingRect {
  /** Distance from the viewport's left edge. */
  x: number;
  /** Distance from the viewport's top edge. */
  y: number;
  width: number;
  height: number;
}

/**
 * Escape closes a zone (port of the app's `zoneEscape`). Called from a
 * capture handler on the zone frame: only the focused zone closes, and only
 * when nothing inside it owns the key first.
 */
export const closeDockZoneOnEscape = (
  event: ReactKeyboardEvent<HTMLElement>,
  isOpen: boolean,
  close: () => void,
  // What counts as inside the zone; defaults to the frame itself.
  scope: Element | null = event.currentTarget,
): void => {
  // A closed zone holds nothing whose Escape is its to take.
  if (event.key !== "Escape" || !isOpen) {
    return;
  }

  // Portalled menus and dialogs own Escape even though their React events
  // still pass through this capture handler.
  if (
    event.target instanceof Node &&
    !(scope ?? event.currentTarget).contains(event.target)
  ) {
    return;
  }

  // An IME composition owns Escape as well: it dismisses the candidate
  // window, and the zone closes only on a clean Escape afterwards.
  const native = event.nativeEvent as unknown as globalThis.KeyboardEvent & {
    isComposing?: boolean;
  };
  if (native.isComposing === true || native.keyCode === 229) {
    return;
  }

  // Something under the zone already handled this Escape.
  if (event.defaultPrevented) {
    return;
  }

  event.preventDefault();
  event.stopPropagation();
  close();
};
