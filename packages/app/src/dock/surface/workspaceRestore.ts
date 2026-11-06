import { decodeGitDiffTarget } from "../../components/git/GitPanel";
import { isServerAvailable } from "../../server/endpoint";
import { apiUrl } from "../../utils/apiUrl";
import {
  closeInstance,
  getSurfaceZonesState,
  tabsOfSurface,
} from "../controller/SurfaceZonesController";
import {
  DIFF_SURFACE_ID,
  type InstanceSurfaceId,
  TERMINAL_SURFACE_ID,
} from "./surfaceInstances";

/**
 * Workspace restoration (design D4): the persisted zone store already
 * restores the arrangement (per-host tab order and active pointers, zone
 * state, sizes) on hydrate; what a reload must still do is reattach to
 * reality — a persisted session that no longer exists on the server drops
 * its terminal tab (and its diffs) from whichever host holds it. Dead ids
 * fall silently; the welcome overlay takes the center when nothing
 * survives. The old Lumino hash is simply absent: nothing reads it.
 */

export async function restoreWorkspace(
  fetchSessionNames: () => Promise<readonly string[]>,
): Promise<void> {
  // The desktop shell with no server has nothing to verify against; keep the
  // persisted arrangement so starting the server restores it as-is.
  if (!isServerAvailable()) return;
  let alive: Set<string>;
  try {
    alive = new Set(await fetchSessionNames());
  } catch {
    // A server that will not answer keeps the persisted arrangement: the
    // terminals' own reconnect flow tells its story, same as before.
    return;
  }
  const state = getSurfaceZonesState();
  const doomed: Array<{ surfaceId: InstanceSurfaceId; id: string }> = [];
  for (const tab of tabsOfSurface(state, TERMINAL_SURFACE_ID)) {
    if (!alive.has(tab.id)) {
      doomed.push({ surfaceId: TERMINAL_SURFACE_ID, id: tab.id });
    }
  }
  for (const tab of tabsOfSurface(state, DIFF_SURFACE_ID)) {
    try {
      if (!alive.has(decodeGitDiffTarget(tab.id).sessionId)) {
        doomed.push({ surfaceId: DIFF_SURFACE_ID, id: tab.id });
      }
    } catch {
      // An undecodable target id belongs to no session: drop it too.
      doomed.push({ surfaceId: DIFF_SURFACE_ID, id: tab.id });
    }
  }
  for (const { surfaceId, id } of doomed) {
    closeInstance(surfaceId, id);
  }
}

/** The sessions list endpoint's names, in the shape restoreWorkspace wants. */
export async function fetchSessionNames(): Promise<readonly string[]> {
  const res = await fetch(apiUrl("/api/sessions?pageSize=100&pageNumber=1"));
  if (!res.ok) throw new Error(`sessions lookup failed: ${res.status}`);
  const data = (await res.json()) as { sessions?: Array<{ name: string }> };
  return (data.sessions ?? []).map((session) => session.name);
}
