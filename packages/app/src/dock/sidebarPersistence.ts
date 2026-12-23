import {
  clampDockSidebarWidth,
  DOCK_SIDEBAR_DEFAULT_WIDTH,
  DOCK_SIDEBAR_MAX_WIDTH,
  DOCK_SIDEBAR_MIN_WIDTH,
} from "@ttyx/ui-kit";
import type { SidebarPanelDef } from "./surface/SidebarRegistry";

// Port of the reference `Sidebar` geometry (design D1). The bounds live in
// the kit's sidebar chrome now — one source of truth for the DOM and the
// persistence clamp — re-exported under the app's established names so the
// model/util layer and its import sites read the same numbers.
export const SIDEBAR_DEFAULT_WIDTH = DOCK_SIDEBAR_DEFAULT_WIDTH;
export const SIDEBAR_MIN_WIDTH = DOCK_SIDEBAR_MIN_WIDTH;
export const SIDEBAR_MAX_WIDTH = DOCK_SIDEBAR_MAX_WIDTH;
export const clampSidebarWidth = clampDockSidebarWidth;

const STORAGE_KEY = "ttyd-sidebar-active";

/**
 * Persisted sidebar state. The left column is the session sidebar (change
 * port-left-sidebar):
 * - `leftOpen` — whether the session sidebar is open; absent reads through
 *   the legacy `left` field below.
 * - `leftWidth` — the sidebar's committed open width; absent means the
 *   default. Read-time clamped to the sidebar's bounds.
 *
 * The legacy `left` field was the sessions bar's active panel id (or null for
 * collapsed). It is now only ever read — to migrate profiles saved before the
 * sidebar — and never written: `null` migrates to closed, any panel id (or an
 * absent field, on a fresh profile) migrates to open.
 *
 * The left rail's active panel joins the same key:
 * - `leftPanel` — the id of the left-rail panel the sidebar hosts. Absent
 *   (a profile saved before the rail hosted more than one panel) or stale
 *   (a panel that no longer registers) falls back to the first registered
 *   left-rail panel.
 *
 * The panels the user parked on the left rail join the same key:
 * - `leftMembers` — the parked panel ids, in join order. The membership store
 *   writes this field; the shell layout's whole-object writes preserve it.
 *
 * The right rail's user composition joins the same key:
 * - `rightOrder` — the saved rail order (panel ids); absent means the
 *   registration order. Registry changes are repaired at read time by
 *   `visibleRightPanels` hygiene, not here.
 * - `rightHidden` — the set of hidden panel ids; absent means nothing hidden,
 *   so panels registered in a later release default to visible.
 *
 * The rail's hover preview joins the same key:
 * - `railPeek` — whether resting the mouse on a rail icon previews that
 *   surface; absent means on, the way the affordance shipped.
 *
 * The floating zone's visibility joins the same key:
 * - `floatVisible` — whether the floating zone card shows over the workspace;
 *   absent means on. While off, its tabs wait in the bottom bar.
 *
 * The right side's `right` field is legacy: it predates the zone layout and
 * is only ever read (the zone store's one-way migration seed), never
 * written. The shell persists the right side's selection through the zone
 * store's own key instead.
 */
export interface PersistedSidebarState {
  leftOpen?: boolean;
  leftWidth?: number;
  /** The left-rail panel the sidebar hosts; absent falls back to the first. */
  leftPanel?: string;
  /** The panels parked on the left rail, in join order. */
  leftMembers?: string[];
  /** @deprecated Read only to migrate the sidebar's open state. */
  left?: string | null;
  /** @deprecated Read once by the zone store's migration seed. */
  right?: string | null;
  rightOrder?: string[];
  rightHidden?: string[];
  railPeek?: boolean;
  floatVisible?: boolean;
}

export interface SidebarViewState {
  open: boolean;
  width: number;
}

/**
 * The written profile: the shell layout's persisted slice, current fields
 * only (unlike `PersistedSidebarState`, the read shape with its legacy
 * fields). The ShellLayoutModel's data source is typed against this.
 */
export interface PersistedShellLayout {
  leftOpen: boolean;
  leftWidth: number;
  leftPanel?: string;
  leftMembers?: string[];
  rightOrder?: string[];
  rightHidden?: string[];
  railPeek?: boolean;
  floatVisible?: boolean;
}

/** The stored object, or `{}` for an absent, legacy or malformed payload. */
function readStoredObject(): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null || !raw.startsWith("{")) return {};
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function saveActivePanels(state: PersistedShellLayout): void {
  try {
    const payload: Record<string, unknown> = { ...state };
    // The membership store owns `leftMembers`; a whole-object write from the
    // shell layout must not drop what it persisted.
    const stored = readStoredObject();
    if (payload.leftMembers === undefined && stored.leftMembers !== undefined) {
      payload.leftMembers = stored.leftMembers;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch {
    // localStorage unavailable (private browsing, quota exceeded)
  }
}

/** Persist the parked panels without touching the shell layout's own fields. */
export function saveLeftRailMembers(ids: readonly string[]): void {
  try {
    const stored = readStoredObject();
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...stored, leftMembers: [...ids] }),
    );
  } catch {
    // localStorage unavailable (private browsing, quota exceeded)
  }
}

/**
 * Resolve the session sidebar's initial state (port-left-sidebar D5): the
 * persisted `leftOpen` wins; a profile saved before the sidebar migrates
 * from the legacy `left` id (`null` → closed, otherwise open; absent → open,
 * the fresh-profile default). A missing or malformed width falls back to the
 * default; an out-of-bounds width clamps to the sidebar's bounds.
 */
export function resolveSidebarView(
  saved: PersistedSidebarState,
): SidebarViewState {
  const open =
    typeof saved.leftOpen === "boolean"
      ? saved.leftOpen
      : saved.left === null
        ? false
        : true;
  const width =
    typeof saved.leftWidth === "number" && Number.isFinite(saved.leftWidth)
      ? clampSidebarWidth(saved.leftWidth)
      : SIDEBAR_DEFAULT_WIDTH;
  return { open, width };
}

/**
 * The left-rail panel the sidebar hosts: the saved id while that panel is
 * still registered, else the first registered one. A profile saved before
 * the rail hosted more than one panel names none, and a panel that left the
 * registry names one that is gone — both land on the first panel.
 */
export function resolveLeftPanel(
  panels: readonly SidebarPanelDef[],
  savedId: string | null | undefined,
): SidebarPanelDef | undefined {
  const savedPanel =
    typeof savedId === "string" && savedId !== ""
      ? panels.find((panel) => panel.id === savedId)
      : undefined;
  return savedPanel ?? panels[0];
}

export function loadActivePanels(): PersistedSidebarState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    // Legacy migration: a bare panel id predates per-side persistence.
    if (!raw.startsWith("{")) return { left: raw };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return {};
    const state: PersistedSidebarState = {};
    for (const side of ["left", "right"] as const) {
      const value = (parsed as Record<string, unknown>)[side];
      if (typeof value === "string" || value === null) state[side] = value;
    }
    // Session sidebar state: a boolean survives, anything else reads as
    // absent (falling through to the legacy `left` migration).
    if (typeof (parsed as Record<string, unknown>).leftOpen === "boolean") {
      state.leftOpen = (parsed as Record<string, unknown>)
        .leftOpen as boolean;
    }
    const savedWidth = (parsed as Record<string, unknown>).leftWidth;
    if (typeof savedWidth === "number" && Number.isFinite(savedWidth)) {
      state.leftWidth = savedWidth;
    }
    // The left rail's active panel: a non-empty id survives, anything else
    // reads as absent (the first registered left-rail panel).
    const savedLeftPanel = (parsed as Record<string, unknown>).leftPanel;
    if (typeof savedLeftPanel === "string" && savedLeftPanel !== "") {
      state.leftPanel = savedLeftPanel;
    }
    // The parked panels: an array of non-empty ids survives, anything else
    // reads as absent (nothing parked).
    const savedMembers = (parsed as Record<string, unknown>).leftMembers;
    if (
      Array.isArray(savedMembers) &&
      savedMembers.every(
        (entry): entry is string => typeof entry === "string" && entry !== "",
      )
    ) {
      state.leftMembers = savedMembers;
    }
    // Rail composition: string arrays survive, anything else reads as absent
    // (registration order, nothing hidden) for profiles saved before this
    // change.
    for (const field of ["rightOrder", "rightHidden"] as const) {
      const value = (parsed as Record<string, unknown>)[field];
      if (
        Array.isArray(value) &&
        value.every((entry): entry is string => typeof entry === "string")
      ) {
        state[field] = value;
      }
    }
    // The hover-preview setting: a boolean survives, anything else reads as
    // absent — which the shell reads as on, the shipped default.
    if (typeof (parsed as Record<string, unknown>).railPeek === "boolean") {
      state.railPeek = (parsed as Record<string, unknown>).railPeek as boolean;
    }
    // The floating zone's visibility: same boolean rule, same on-by-default.
    if (typeof (parsed as Record<string, unknown>).floatVisible === "boolean") {
      state.floatVisible = (parsed as Record<string, unknown>)
        .floatVisible as boolean;
    }
    return state;
  } catch {
    return {};
  }
}

