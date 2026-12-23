// The shell's bottom status strip: keyed items in a leading and a trailing
// group, each a label with an optional icon and a status tone. Every intent
// belongs to the caller — the bar reports an activation by key, renders the
// caller's hover content in a popover, and the caller's menu content inside
// the kit's anchored menu; it keeps no selection or open state of its own
// beyond the menu's own transient chrome.
import { type ReactNode, useRef } from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../../components/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/tooltip";
import { useUiKitStrings } from "../../i18n";
import { cn } from "../../lib/utils";

/** How long an item's hover popover waits — the strip is scanned, not read. */
const HOVER_DELAY_MS = 300;

/** How long the popover stays once the pointer leaves the item: long enough
 * to cross the gap into hover content the caller made clickable. */
const HOVER_CLOSE_DELAY_MS = 150;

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
  /** Caller-resolved foreground color, overriding the tone's. A CSS color or
   * a theme variable; omitted for the tone's own color. */
  color?: string;
  /** Caller-resolved background color — the item's own surface, for statuses
   * the tone alone does not carry. Omitted for the bar's own background. */
  backgroundColor?: string;
  /** The caller's word for the current state, folded into the accessible
   * name in place of the tone's own word ("ready", "stopped", …). */
  state?: string;
  /** Hover title; the accessible name when omitted. */
  title?: string;
  /** Caller-rendered hover content. Present, the item shows it in a popover
   * on hover and focus — the item's own activation stays the click. */
  hover?: ReactNode;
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

/** One item: a plain button, the trigger of its anchored menu, or a button
 * with a hover popover. A menu dismissal hands focus back to the item even
 * when the pointer landed elsewhere — the strip is the keyboard's home along
 * the shell's floor. */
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
      // A hover popover is the item's own hover content; a native title
      // beside it would show the same words twice.
      title={item.hover ? undefined : (item.title ?? name)}
      style={
        item.color || item.backgroundColor
          ? { color: item.color, backgroundColor: item.backgroundColor }
          : undefined
      }
      onClick={() => onActivate?.(item.key)}
    >
      {item.icon ?? null}
      <span className="ttyd-status-bar__label">{item.label}</span>
    </button>
  );
  if (!item.menu) {
    if (!item.hover) return button;
    return (
      <Tooltip delayDuration={HOVER_DELAY_MS} closeDelay={HOVER_CLOSE_DELAY_MS}>
        <TooltipTrigger asChild>{button}</TooltipTrigger>
        <TooltipContent
          side="top"
          align="start"
          sideOffset={6}
          className="ttyd-status-bar__hover"
          data-status-bar-hover={item.key}
        >
          {item.hover}
        </TooltipContent>
      </Tooltip>
    );
  }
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
