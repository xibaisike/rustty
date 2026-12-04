// The floating zone's minimized form: a fixed bottom bar of pill tabs, one per
// minimized zone — floating or docked. Clicking a pill restores that zone; a
// docked zone's pill is named after its origin zone unless the caller labels
// it. The caller owns both the list and the restore intent, like every other
// dock seam.
import type { ReactNode } from "react";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";
import type { DockZone } from "./types";

/** One minimized zone, as its pill appears in the bar. */
export interface DockFloatingBarItem {
  /** Stable key, also the `data-floating-pill` anchor. */
  key: string;
  /** Visible label. Omitted, the pill names its origin zone (`zone`); without
   * either, the key. */
  label?: string;
  /** Caller-resolved themed glyph; `null`/omitted for icon-less pills. */
  icon?: ReactNode | null;
  /** The zone this minimized zone came from. Names the pill when `label` is
   * absent, and anchors `data-floating-pill-zone`. */
  zone?: DockZone;
}

export interface DockFloatingBarProps {
  /** The minimized zones, in display order. Empty renders nothing. */
  items: readonly DockFloatingBarItem[];
  /** A pill was clicked: restore that zone. */
  onRestore: (key: string) => void;
  /** Accessible name of the bar; defaults to the kit's "Minimized panels". */
  ariaLabel?: string;
  className?: string;
}

/**
 * The dock's floating floor: a fixed bottom-center strip of pill tabs that
 * stand for the zones the user minimized. A pill restores its zone; a docked
 * zone's pill is named after its origin zone unless the caller labels it, and
 * the strip scrolls sideways when the pills outgrow the viewport.
 */
export function DockFloatingBar({
  items,
  onRestore,
  ariaLabel,
  className,
}: DockFloatingBarProps) {
  const strings = useUiKitStrings();
  if (items.length === 0) return null;

  const zoneLabels: Record<DockZone, string> = {
    left: strings.dock.zoneLeft,
    right: strings.dock.zoneRight,
    bottom: strings.dock.zoneBottom,
  };

  return (
    <div
      className={cn("ttyd-floating-bar oc-glass-floating", className)}
      data-floating-bar=""
      role="toolbar"
      aria-label={ariaLabel ?? strings.dock.minimizedPanels}
    >
      {items.map((item) => {
        const label =
          item.label ?? (item.zone ? zoneLabels[item.zone] : item.key);
        return (
          <button
            key={item.key}
            type="button"
            className="ttyd-floating-bar__pill"
            data-floating-pill={item.key}
            data-floating-pill-zone={item.zone}
            title={label}
            aria-label={`${strings.dock.restorePanel}: ${label}`}
            onClick={() => onRestore(item.key)}
          >
            {item.icon ?? null}
            <span className="ttyd-floating-bar__label">{label}</span>
          </button>
        );
      })}
    </div>
  );
}
