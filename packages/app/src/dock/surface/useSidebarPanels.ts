import { useSyncExternalStore } from "react";
import {
  getSidebarPanelsVersion,
  subscribeSidebarPanels,
} from "./SidebarRegistry";

/**
 * Controller — re-renders the caller whenever a panel is registered, updated
 * or unregistered, so registry reads taken during render stay current.
 */
export function useSidebarPanelsVersion(): number {
  return useSyncExternalStore(
    subscribeSidebarPanels,
    getSidebarPanelsVersion,
    getSidebarPanelsVersion,
  );
}
