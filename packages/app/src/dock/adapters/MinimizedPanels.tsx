// The dock's minimized-panel registry: each zone frame (and the floating zone
// card) registers the pill its minimized state contributes, and the shell
// renders one DockFloatingBar for the whole dock. The frames stay the owners
// of their presentation state (floating/docked, label, restore); this module
// only joins their entries.

import { DockFloatingBar, type DockFloatingBarItem } from "@ttyx/ui-kit";
import {
  createContext,
  type ReactElement,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { SurfaceZone } from "../zone/zoneHosts";

/** A pane host that can minimize into the shell's one bottom bar, or a rail
 * surface represented there directly (the narrow layout's rail replacement). */
export type MinimizedPanelKey = SurfaceZone | "float" | `surface:${string}`;

const isZoneKey = (key: MinimizedPanelKey): key is SurfaceZone =>
  key === "left" || key === "bottom" || key === "right";

/** What one minimized zone contributes to the dock's bottom bar. */
export interface MinimizedPanelEntry {
  /** The host that minimized; also the pill's stable key (one panel per host). */
  key: MinimizedPanelKey;
  /** Visible label for a floating card; omitted for a docked zone, whose pill
   * names its origin zone. */
  label?: string;
  icon?: ReactNode | null;
  /** Puts the zone back on screen. */
  restore: () => void;
}

interface MinimizedPanelsApi {
  set: (entry: MinimizedPanelEntry) => void;
  clear: (key: MinimizedPanelKey) => void;
}

const MinimizedPanelsApiContext = createContext<MinimizedPanelsApi | null>(
  null,
);
const MinimizedPanelsEntriesContext = createContext<
  readonly MinimizedPanelEntry[]
>([]);

/**
 * Provides the shell's one bottom bar to every zone frame: frames register the
 * pill a minimized zone contributes, and `MinimizedPanelsBar` lists them all.
 * Per-shell React state (not a global store): a remount drops the minimized
 * set, and two shells never share a bar.
 */
export function MinimizedPanelsProvider({ children }: { children: ReactNode }) {
  const [entries, setEntries] = useState<
    ReadonlyMap<MinimizedPanelKey, MinimizedPanelEntry>
  >(() => new Map());

  const set = useCallback((entry: MinimizedPanelEntry) => {
    setEntries((current) => {
      const existing = current.get(entry.key);
      if (
        existing !== undefined &&
        existing.label === entry.label &&
        existing.icon === entry.icon &&
        existing.restore === entry.restore
      ) {
        return current;
      }
      const next = new Map(current);
      next.set(entry.key, entry);
      return next;
    });
  }, []);

  const clear = useCallback((key: MinimizedPanelKey) => {
    setEntries((current) => {
      if (!current.has(key)) return current;
      const next = new Map(current);
      next.delete(key);
      return next;
    });
  }, []);

  const api = useMemo(() => ({ set, clear }), [clear, set]);
  const list = useMemo(() => [...entries.values()], [entries]);

  return (
    <MinimizedPanelsApiContext.Provider value={api}>
      <MinimizedPanelsEntriesContext.Provider value={list}>
        {children}
      </MinimizedPanelsEntriesContext.Provider>
    </MinimizedPanelsApiContext.Provider>
  );
}

/** Whether a shell provider is above the frame (false in standalone frames). */
export function useMinimizedPanelsAvailable(): boolean {
  return useContext(MinimizedPanelsApiContext) !== null;
}

/** Registers a host's minimized pill while `entry` is non-null. */
export function useMinimizedPanel(
  key: MinimizedPanelKey,
  entry: Omit<MinimizedPanelEntry, "key"> | null,
): void {
  const api = useContext(MinimizedPanelsApiContext);
  const label = entry?.label;
  const icon = entry?.icon;
  const restore = entry?.restore;
  const active = entry !== null;
  const set = api?.set;
  const clear = api?.clear;

  useEffect(() => {
    if (
      !active ||
      set === undefined ||
      clear === undefined ||
      restore === undefined
    ) {
      return;
    }
    set({ key, label, icon, restore });
    return () => clear(key);
  }, [active, clear, icon, key, label, restore, set]);
}

/** The shell's single bottom bar, built from every minimized host. */
export function MinimizedPanelsBar(): ReactElement | null {
  const entries = useContext(MinimizedPanelsEntriesContext);
  if (entries.length === 0) return null;

  const items: DockFloatingBarItem[] = entries.map((entry) =>
    entry.label === undefined && isZoneKey(entry.key)
      ? { key: entry.key, zone: entry.key }
      : {
          key: entry.key,
          label: entry.label ?? "Floating",
          icon: entry.icon ?? null,
        },
  );

  return (
    <DockFloatingBar
      items={items}
      onRestore={(key) => {
        entries.find((entry) => entry.key === key)?.restore();
      }}
    />
  );
}
