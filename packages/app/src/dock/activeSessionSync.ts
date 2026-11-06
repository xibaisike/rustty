import { activeSessionApi } from "./controller/ActiveSessionController";
import {
  getSurfaceZonesState,
  subscribeSurfaceZones,
} from "./controller/SurfaceZonesController";
import type { PaneHost, SurfaceZonesState } from "./models/SurfaceZonesModel";
import { TERMINAL_SURFACE_ID } from "./surface/surfaceInstances";

/** Every host a terminal tab can live in; order only tie-breaks equal stamps. */
const TERMINAL_HOSTS: readonly PaneHost[] = [
  "center",
  "left",
  "right",
  "bottom",
  "float",
];

/**
 * The session whose terminal the user activated most recently, derived from
 * the zone store — the one place every activation path converges.
 *
 * Activating a tab (`activateInstance`) stamps it with the newest
 * `lastActive`, whether it came from the center tab strip, a zone's tab
 * strip, the rail's "Terminals" entry, a workspace restore, or `openSurface`.
 * That makes the newest terminal stamp the active session, so the rail
 * panels (Info, Git, Files) follow a clicked tab exactly as they follow the
 * sessions list — no activation site has to remember to publish.
 *
 * Non-terminal tabs (editor, diff, notebook) never become the active
 * session: opening a file must not move the explorer off the terminal's cwd.
 */
export function activeSessionOfZones(state: SurfaceZonesState): string | null {
  let newest: { id: string; lastActive: number } | null = null;
  for (const host of TERMINAL_HOSTS) {
    for (const tab of state.tabs[host]) {
      if (tab.surfaceId !== TERMINAL_SURFACE_ID) continue;
      if (newest === null || tab.lastActive > newest.lastActive) {
        newest = { id: tab.id, lastActive: tab.lastActive };
      }
    }
  }
  return newest?.id ?? null;
}

/**
 * Publish the zone-derived active session into the shared active-session
 * model. Idempotent: it writes only when the identity really changed, so a
 * commit that does not touch terminals costs one comparison.
 */
export function syncActiveSessionFromZones(): void {
  const active = activeSessionOfZones(getSurfaceZonesState());
  if (active !== null && active !== activeSessionApi.activeSessionId) {
    activeSessionApi.activateSession(active);
  }
}

let uninstall: (() => void) | null = null;

/**
 * Keep the active session in step with tab activation for the app's lifetime.
 * Installed once at shell boot; the returned disposer exists for tests.
 */
export function installActiveSessionSync(): () => void {
  if (uninstall === null) {
    uninstall = subscribeSurfaceZones(syncActiveSessionFromZones);
    syncActiveSessionFromZones();
  }
  const disposer = uninstall;
  return () => {
    if (uninstall !== disposer) return;
    uninstall();
    uninstall = null;
  };
}

/** Test seam: forget the installed subscription so a test installs its own. */
export function __resetActiveSessionSyncForTests(): void {
  uninstall?.();
  uninstall = null;
}
