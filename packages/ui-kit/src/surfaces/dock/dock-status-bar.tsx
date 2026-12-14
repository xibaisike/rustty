// The shell's bottom status strip: keyed items in a leading and a trailing
// group, each a label with an optional icon and a status tone. Every intent
// belongs to the caller — the bar reports an activation by key and renders the
// caller's menu content inside the kit's anchored menu; it keeps no selection
// or open state of its own beyond the menu's own transient chrome.
import { type ReactNode, useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/dropdown-menu";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";

/** The status an item reports, as its color and its default state word. */
export type DockStatusBarTone = "neutral" | "success" | "warning" | "danger";

/** One status item, as the caller's model resolves it. */
export interface DockStatusBarItem {
  /** Stable key, also the `data-status-bar-item` anchor and activation id. */
  key: string;
  /** Visible label — the item's subject. Truncates rather than growing. */
  label: string;
  /** Caller-resolved themed glyph; `null`/omitted for icon-less items. */
  icon?: ReactNode | null;
  /** The reported status; `neutral` when omitted. */
  tone?: DockStatusBarTone;
  /** The caller's word for the current state, folded into the accessible
   * name in place of the tone's own word ("ready", "stopped", …). */
  state?: string;
  /** Hover title; the accessible name when omitted. */
  title?: string;
  /** Caller-rendered menu content. Present, the item opens it on activation
   * instead of being a plain button. */
  menu?: ReactNode;
}

export interface DockStatusBarProps {
  /** Items at the start edge, in display order. */
  leading?: readonly DockStatusBarItem[];
  /** Items at the end edge, in display order. */
  trailing?: readonly DockStatusBarItem[];
  /** An item was activated, by pointer or keyboard: its key. */
  onActivate?: (key: string) => void;
  /** Accessible name of the strip; defaults to the kit's "Status bar". */
  ariaLabel?: string;
  className?: string;
}

/**
 * The dock's status bar: a fixed-height strip along the shell's bottom edge,
 * with the caller's items grouped at the start and end edges. An item names
 * its subject and its state to assistive technology, reports activation by
 * key, and may anchor a menu the caller fills. Long labels truncate; the bar
 * never grows.
 */
export function DockStatusBar({
  leading = [],
  trailing = [],
  onActivate,
  ariaLabel,
  className,
}: DockStatusBarProps) {
  const strings = useUiKitStrings();
  const toneWords: Record<DockStatusBarTone, string> = {
    neutral: strings.dock.statusBarTone.neutral,
    success: strings.dock.statusBarTone.success,
    warning: strings.dock.statusBarTone.warning,
    danger: strings.dock.statusBarTone.danger,
  };

  const renderItem = (item: DockStatusBarItem) => (
    <StatusBarItem
      key={item.key}
      item={item}
      toneWords={toneWords}
      onActivate={onActivate}
    />
  );

  return (
    <div
      className={cn("ttyd-status-bar", className)}
      data-status-bar=""
      role="toolbar"
      aria-label={ariaLabel ?? strings.dock.statusBarLabel}
    >
      {leading.length > 0 ? (
        <div className="ttyd-status-bar__group" data-status-bar-group="leading">
          {leading.map(renderItem)}
        </div>
      ) : null}
      {trailing.length > 0 ? (
        <div
          className="ttyd-status-bar__group ttyd-status-bar__group--trailing"
          data-status-bar-group="trailing"
        >
          {trailing.map(renderItem)}
        </div>
      ) : null}
    </div>
  );
}

/** One item: a plain button, or the trigger of its anchored menu. A menu
 * dismissal hands focus back to the item even when the pointer landed
 * elsewhere — the strip is the keyboard's home along the shell's floor. */
function StatusBarItem({
  item,
  toneWords,
  onActivate,
}: {
  item: DockStatusBarItem;
  toneWords: Record<DockStatusBarTone, string>;
  onActivate?: (key: string) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const tone = item.tone ?? "neutral";
  const name = `${item.label}: ${item.state ?? toneWords[tone]}`;
  const button = (
    <button
      ref={triggerRef}
      type="button"
      className={cn("ttyd-status-bar__item", `ttyd-status-bar__item--${tone}`)}
      data-status-bar-item={item.key}
      data-tone={tone}
      aria-label={name}
      title={item.title ?? name}
      onClick={() => onActivate?.(item.key)}
    >
      {item.icon ?? null}
      <span className="ttyd-status-bar__label">{item.label}</span>
    </button>
  );
  if (!item.menu) return button;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{button}</DropdownMenuTrigger>
      <DropdownMenuContent
        side="top"
        align="start"
        className="ttyd-status-bar__menu"
        data-status-bar-menu={item.key}
        finalFocus={triggerRef}
      >
        {item.menu}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
