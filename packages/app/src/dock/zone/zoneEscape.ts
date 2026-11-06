import type { KeyboardEvent } from "react";

/**
 * Escape closes a zone (port of the reference `zoneEscape`). Called from a
 * capture handler on the zone frame: only the focused zone closes, and only
 * when nothing inside it owns the key first.
 */
export const closeZoneOnEscape = (
  event: KeyboardEvent<HTMLElement>,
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
  const native = event.nativeEvent as unknown as
    & globalThis.KeyboardEvent
    & { isComposing?: boolean };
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
