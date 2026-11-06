import { getPanelsBySide, type SidebarSide } from "./surface/SidebarRegistry";

export interface SidebarPanelRequest {
  side: SidebarSide;
  panelId: string;
}

type Listener = (request: SidebarPanelRequest) => void;

const listeners = new Set<Listener>();

/**
 * Ask the shell to make a sidebar panel active (used, for example, by the
 * Info panel's change-counts row to surface the Git panel). A `"left"`
 * request switches the sessions bar; every other request activates a
 * surface in its current zone. The request is dropped when the panel is not
 * registered for the requested rail or when the shell is not listening; it
 * never throws.
 */
export function activateSidebarPanel(
  side: SidebarSide,
  panelId: string,
): void {
  if (!getPanelsBySide(side).some((panel) => panel.id === panelId)) return;
  for (const listener of listeners) listener({ side, panelId });
}

export function onSidebarPanelRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
