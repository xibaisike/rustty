// derived from: ttyx/packages/app/src/dock/peekGuards.ts @ 15aff70
// provenance: extract-dock-layout-into-ui-kit (openspec)
//
// The DOM guards both hover affordances share: the collapsed session
// sidebar's peek (dock-sidebar-peek) and the app's context-rail hover preview
// hold themselves open while the reader is busy with something they started
// inside the floating panel, and let go otherwise. They read the live DOM, so
// they sit beside the controllers rather than in the models.

export const POPUP_SELECTOR =
  '[role="menu"], [role="dialog"], [role="alertdialog"], [role="listbox"]';

/**
 * Menus, dialogs and pickers render in portals outside the app root; the
 * same roles inside it are parts of the page that are always there.
 */
export const isPortalledPopup = (element: Element): boolean =>
  !document.getElementById("root")?.contains(element);

/**
 * A menu, dialog or picker the reader opened from the floating panel, or an
 * inline rename keeping focus in a field, holds it open until they are done.
 */
export const isHeldOpen = (overlay: HTMLElement | null): boolean => {
  const active = document.activeElement;
  if (
    overlay &&
    active instanceof HTMLElement &&
    overlay.contains(active) &&
    (active.isContentEditable || active.matches("input, textarea"))
  ) {
    return true;
  }
  return Array.from(document.querySelectorAll(POPUP_SELECTOR)).some(
    (element) => isPortalledPopup(element) && element.getClientRects().length > 0,
  );
};