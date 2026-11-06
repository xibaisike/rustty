import { createContext, useContext } from "react";

/**
 * The zone frame's header toolbar slot (port of the reference
 * `contextPanelHeaderSlot`): the frame renders a mount point in its header
 * beside the tab strip, and the active surface renders its own toolbar into it
 * through this context. No built-in surface uses the slot yet — the seam ships with
 * the frame so surfaces can adopt it without shell changes.
 */

const ZoneHeaderSlotContext = createContext<HTMLDivElement | null>(null);

export const ZoneHeaderSlotProvider = ZoneHeaderSlotContext.Provider;

/** The header slot element of the zone hosting the calling surface. */
export function useZoneHeaderSlot(): HTMLDivElement | null {
  return useContext(ZoneHeaderSlotContext);
}
