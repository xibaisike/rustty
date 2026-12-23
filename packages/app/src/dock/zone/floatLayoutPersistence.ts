import {
  type DockFloatingRect,
  ZONE_MIN_HEIGHT,
  ZONE_MIN_WIDTH,
} from "@ttyx/ui-kit";
import { getPanelById, isSurfacePanel } from "../surface/SidebarRegistry";
import { isInstanceSurface } from "../surface/surfaceInstances";
import type { SurfaceZone } from "./zoneHosts";

/**
 * Persistence for the dock's floating presentation: the `ttyd-dock-float-layout`
 * localStorage key. The zone layout store (`ttyd-surface-zones`) already keeps
 * which surface each zone shows and its docked size; this key keeps what that
 * store does not — the floating cards' viewport rects, their minimized and
 * maximized flags, their renamed labels, and which surfaces the user popped
 * out of which zone — so a reload restores the float zone and the zone cards
 * exactly where the user left them. A stored left-zone pop-out or card view is
 * dropped on read: that zone no longer exists.
 *
 * Every writer patches one slice (read–merge–write), so the card chrome and
 * the pop-out map never overwrite each other. Reads keep stored rects intact;
 * only the load* helpers clamp into the current viewport, so a profile saved
 * on a larger window still opens on screen without a save from a small window
 * rewriting the stored rects.
 */

const STORAGE_KEY = "ttyd-dock-float-layout";
const STATE_VERSION = 1;

/** One floating card's persisted chrome. */
export interface FloatCardView {
  rect?: DockFloatingRect;
  minimized?: boolean;
  expanded?: boolean;
  renamed?: string;
}

/** A card-view patch; `renamed: null` clears the stored label. */
export interface FloatCardPatch {
  rect?: DockFloatingRect;
  minimized?: boolean;
  expanded?: boolean;
  renamed?: string | null;
}

export interface PersistedFloatLayout {
  /** surfaceId → the zone the user popped it out of. */
  floated: Record<string, SurfaceZone>;
  /** The dedicated float zone's card (the `float` pane host). */
  floatZone: FloatCardView;
  /** Per-zone floating card chrome (an instance surface's pop-out). */
  zones: Partial<Record<SurfaceZone, FloatCardView>>;
  /** Per-surface popped-out panel card chrome. */
  panels: Record<string, FloatCardView>;
}

const isZone = (value: unknown): value is SurfaceZone =>
  value === "right" || value === "bottom";

const isRegisteredSurface = (id: string): boolean => {
  if (isInstanceSurface(id)) return true;
  const panel = getPanelById(id);
  return panel !== undefined && isSurfacePanel(panel);
};

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value);

/** A rect handed to the UI fits the current viewport, at the zone minimums. */
const clampRect = (rect: DockFloatingRect): DockFloatingRect => {
  const viewportWidth =
    typeof window === "undefined" ? rect.width : window.innerWidth;
  const viewportHeight =
    typeof window === "undefined" ? rect.height : window.innerHeight;
  const width = Math.round(
    Math.min(
      Math.max(rect.width, ZONE_MIN_WIDTH),
      Math.max(ZONE_MIN_WIDTH, viewportWidth),
    ),
  );
  const height = Math.round(
    Math.min(
      Math.max(rect.height, ZONE_MIN_HEIGHT),
      Math.max(ZONE_MIN_HEIGHT, viewportHeight),
    ),
  );
  return {
    width,
    height,
    x: Math.round(
      Math.min(Math.max(rect.x, 0), Math.max(0, viewportWidth - width)),
    ),
    y: Math.round(
      Math.min(Math.max(rect.y, 0), Math.max(0, viewportHeight - height)),
    ),
  };
};

const parseRect = (value: unknown): DockFloatingRect | null => {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  if (
    !isFiniteNumber(record.x) ||
    !isFiniteNumber(record.y) ||
    !isFiniteNumber(record.width) ||
    !isFiniteNumber(record.height) ||
    record.width <= 0 ||
    record.height <= 0
  ) {
    return null;
  }
  return {
    x: record.x,
    y: record.y,
    width: record.width,
    height: record.height,
  };
};

/** Clamp only when handing a rect to the UI, never inside read(): writers
 * read–merge–write, so a clamped read would persist small-viewport rects. */
const clampCardView = (view: FloatCardView): FloatCardView =>
  view.rect === undefined ? view : { ...view, rect: clampRect(view.rect) };

const parseCardView = (value: unknown): FloatCardView => {
  if (typeof value !== "object" || value === null) return {};
  const record = value as Record<string, unknown>;
  const view: FloatCardView = {};
  const rect = parseRect(record.rect);
  if (rect !== null) view.rect = rect;
  if (typeof record.minimized === "boolean") view.minimized = record.minimized;
  if (typeof record.expanded === "boolean") view.expanded = record.expanded;
  if (typeof record.renamed === "string" && record.renamed !== "") {
    view.renamed = record.renamed;
  }
  return view;
};

const emptyLayout = (): PersistedFloatLayout => ({
  floated: {},
  floatZone: {},
  zones: {},
  panels: {},
});

const read = (): PersistedFloatLayout => {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return emptyLayout();
  }
  if (raw === null) return emptyLayout();
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyLayout();
  }
  if (typeof parsed !== "object" || parsed === null) return emptyLayout();
  const record = parsed as Record<string, unknown>;
  if (record.version !== STATE_VERSION) return emptyLayout();

  const layout = emptyLayout();
  // Pop-outs survive only for surfaces that still register; a stale id must
  // not resurrect a card the registry no longer knows.
  if (typeof record.floated === "object" && record.floated !== null) {
    for (const [id, zone] of Object.entries(
      record.floated as Record<string, unknown>,
    )) {
      if (isZone(zone) && isRegisteredSurface(id)) layout.floated[id] = zone;
    }
  }
  layout.floatZone = parseCardView(record.floatZone);
  if (typeof record.zones === "object" && record.zones !== null) {
    for (const zone of ["right", "bottom"] as const) {
      const view = parseCardView(
        (record.zones as Record<string, unknown>)[zone],
      );
      if (Object.keys(view).length > 0) layout.zones[zone] = view;
    }
  }
  if (typeof record.panels === "object" && record.panels !== null) {
    for (const [id, value] of Object.entries(
      record.panels as Record<string, unknown>,
    )) {
      if (!isRegisteredSurface(id) || isInstanceSurface(id)) continue;
      const view = parseCardView(value);
      if (Object.keys(view).length > 0) layout.panels[id] = view;
    }
  }
  return layout;
};

const write = (layout: PersistedFloatLayout): void => {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ version: STATE_VERSION, ...layout }),
    );
  } catch {
    // localStorage unavailable (private browsing, quota exceeded)
  }
};

const mergeCardView = (
  current: FloatCardView,
  patch: FloatCardPatch,
): FloatCardView => {
  const next: FloatCardView = { ...current };
  if (patch.rect !== undefined) next.rect = patch.rect;
  if (patch.minimized !== undefined) next.minimized = patch.minimized;
  if (patch.expanded !== undefined) next.expanded = patch.expanded;
  if (patch.renamed !== undefined) {
    if (patch.renamed === null || patch.renamed === "") delete next.renamed;
    else next.renamed = patch.renamed;
  }
  return next;
};

// ─── Pop-out map (the FloatingZones provider's slice) ────────────────────────

export function loadFloatedZones(): Record<string, SurfaceZone> {
  return read().floated;
}

export function saveFloatedZones(floated: Record<string, SurfaceZone>): void {
  const layout = read();
  layout.floated = { ...floated };
  write(layout);
}

// ─── The dedicated float zone's card ─────────────────────────────────────────

export function loadFloatZoneView(): FloatCardView {
  return clampCardView(read().floatZone);
}

export function saveFloatZoneView(patch: FloatCardPatch): void {
  const layout = read();
  layout.floatZone = mergeCardView(layout.floatZone, patch);
  write(layout);
}

// ─── A docked zone's floating card (instance-surface pop-outs) ───────────────

export function loadZoneCardView(zone: SurfaceZone): FloatCardView {
  return clampCardView(read().zones[zone] ?? {});
}

export function saveZoneCardView(
  zone: SurfaceZone,
  patch: FloatCardPatch,
): void {
  const layout = read();
  layout.zones[zone] = mergeCardView(layout.zones[zone] ?? {}, patch);
  write(layout);
}

// ─── A popped-out panel's own card ───────────────────────────────────────────

export function loadPanelCardView(surfaceId: string): FloatCardView {
  return clampCardView(read().panels[surfaceId] ?? {});
}

export function savePanelCardView(
  surfaceId: string,
  patch: FloatCardPatch,
): void {
  const layout = read();
  layout.panels[surfaceId] = mergeCardView(
    layout.panels[surfaceId] ?? {},
    patch,
  );
  write(layout);
}

/** Docking or closing a popped-out panel drops its card's memory. */
export function clearPanelCardView(surfaceId: string): void {
  const layout = read();
  if (layout.panels[surfaceId] === undefined) return;
  delete layout.panels[surfaceId];
  write(layout);
}
