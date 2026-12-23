import { saveLeftRailMembers } from "../sidebarPersistence";
import { getPanelById, isLeftRailPanel } from "./SidebarRegistry";
import { isInstanceSurface } from "./surfaceInstances";

/**
 * Which single-instance panels the user parked on the left rail, in join
 * order. The registry owns what a panel *is*; this owns where the user put
 * it. Module state in the codebase's external-store idiom, like `zoneHosts`.
 *
 * The registry's selectors read this module and this module reads the
 * registry's panels — both only inside functions, never at module scope, so
 * the cycle is safe.
 */

let memberIds: readonly string[] = [];
const listeners = new Set<() => void>();

/** A panel the rail can host: a registered single-instance surface panel. */
function isParkable(id: string): boolean {
  if (isInstanceSurface(id)) return false;
  const panel = getPanelById(id);
  return panel !== undefined && !isLeftRailPanel(panel);
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, index) => id === b[index]);

const publish = (next: readonly string[], persist: boolean): void => {
  if (sameIds(next, memberIds)) return;
  memberIds = next;
  if (persist) saveLeftRailMembers(next);
  for (const listener of listeners) listener();
};

/** The parked panels, in join order — a stable reference between changes. */
export function getLeftRailMembers(): readonly string[] {
  return memberIds;
}

export function isLeftRailMember(id: string): boolean {
  return memberIds.includes(id);
}

export function subscribeLeftRailMembers(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Seed the members from a persisted profile, dropping what the rail cannot host. */
export function hydrateLeftRailMembers(ids: readonly string[]): void {
  const next: string[] = [];
  for (const id of ids) {
    if (isParkable(id) && !next.includes(id)) next.push(id);
  }
  publish(next, false);
}

/** Park a panel on the left rail; false when the rail cannot host it. */
export function parkOnLeftRail(id: string): boolean {
  if (!isParkable(id) || memberIds.includes(id)) return false;
  publish([...memberIds, id], true);
  return true;
}

/** Return a parked panel to the zone layout; false when it was not parked. */
export function unparkFromLeftRail(id: string): boolean {
  if (!memberIds.includes(id)) return false;
  publish(
    memberIds.filter((member) => member !== id),
    true,
  );
  return true;
}

/** Reset the members (for testing). */
export function resetLeftRailMembers(): void {
  memberIds = [];
}
