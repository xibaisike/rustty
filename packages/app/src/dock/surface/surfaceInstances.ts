/**
 * The legacy instance model of the multi-instance surfaces, retained for
 * the one-way persistence migration (design D6): a payload written before
 * mixed tabs held one list per surface, each instance with a home — the
 * center or one zone — and a last-active stamp. `loadSurfaceZones` derives
 * those into per-host tab lists; nothing else reads this shape.
 *
 * What replaced it lives in `surfaceZonesStore.ts`: one ordered tab list
 * per host mixing the surfaces, with a stored active-tab pointer.
 */

/** The surfaces that hold instances (ids match the content registry). */
export const INSTANCE_SURFACES = ["editor", "diff", "terminal", "notebook"] as const;

export type InstanceSurfaceId = (typeof INSTANCE_SURFACES)[number];

/** The multi-instance surface ids by name, for call sites that mean one. */
export const TERMINAL_SURFACE_ID: InstanceSurfaceId = "terminal";
export const EDITOR_SURFACE_ID: InstanceSurfaceId = "editor";
export const DIFF_SURFACE_ID: InstanceSurfaceId = "diff";
/** Agent notebooks (add-agent-notebook-mvp): instance id = document path. */
export const NOTEBOOK_SURFACE_ID: InstanceSurfaceId = "notebook";

export function isInstanceSurface(surfaceId: string): surfaceId is InstanceSurfaceId {
  return (INSTANCE_SURFACES as readonly string[]).includes(surfaceId);
}

/** One legacy instance: keyed by session id (terminal) or path (editor,
 * diff-encoded target, notebook document). */
export interface SurfaceInstance {
  id: string;
  /** The host this instance lived in. */
  home: "left" | "right" | "bottom" | "center";
  /** Order stamp: the highest in its home was the one that host showed. */
  lastActive: number;
}

const isPaneHost = (value: unknown): value is SurfaceInstance["home"] =>
  value === "left" || value === "right" || value === "bottom" || value === "center";

/**
 * Where a new instance of a surface starts: terminals open in the center;
 * editor/diff/notebook instances open in the surface's placed zone, else
 * the right.
 */
export function defaultInstanceHome(
  surfaceId: InstanceSurfaceId,
  placement?: "left" | "right" | "bottom",
): SurfaceInstance["home"] {
  if (placement) return placement;
  return surfaceId === "terminal" ? "center" : "right";
}

/**
 * The instance list for legacy surface ids, with hygiene: unknown surfaces
 * and malformed entries are dropped, duplicate ids collapse to the first,
 * homes fall back to the surface default when invalid.
 */
export function sanitizeSurfaceInstances(
  value: unknown,
): Record<string, SurfaceInstance[]> {
  const out: Record<string, SurfaceInstance[]> = {};
  if (typeof value !== "object" || value === null) return out;
  for (const [surfaceId, list] of Object.entries(
    value as Record<string, unknown>,
  )) {
    if (!isInstanceSurface(surfaceId)) continue;
    if (!Array.isArray(list)) continue;
    const seen = new Set<string>();
    const kept: SurfaceInstance[] = [];
    for (const entry of list) {
      if (typeof entry !== "object" || entry === null) continue;
      const record = entry as Record<string, unknown>;
      const id = record.id;
      if (typeof id !== "string" || id === "" || seen.has(id)) continue;
      seen.add(id);
      const home = isPaneHost(record.home)
        ? record.home
        : defaultInstanceHome(surfaceId);
      const lastActive =
        typeof record.lastActive === "number" && Number.isFinite(record.lastActive)
          ? record.lastActive
          : 0;
      kept.push({ id, home, lastActive });
    }
    if (kept.length > 0) out[surfaceId] = kept;
  }
  return out;
}
