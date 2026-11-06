// Surface exemplar (change add-ui-kit, task 5.1). Follows OpenChamber's
// hover-action grammar: the actions reach in over the row's end and the text
// they cover fades beneath them, so the row never re-lays itself out.
import * as React from "react";

import { cn } from "../lib/utils";

/** Widths the reserve steps through, as in the reference rows. */
const RESERVE_BY_ACTION_COUNT = [10, 28, 46, 64] as const;

export interface HoverActionRowProps extends Omit<React.ComponentProps<"div">, "children"> {
  children?: React.ReactNode;
  /** Leading marker (an icon, a status dot) — never covered or faded. */
  leading?: React.ReactNode;
  /** Trailing meta (a timestamp, a count) — it fades while actions are shown. */
  meta?: React.ReactNode;
  /** Hover-revealed actions, rendered at the row's end. */
  actions?: React.ReactNode;
  /** How far the actions reach in from the row's end edge, in pixels. */
  actionsReserve?: number;
  /** Action count, when the actions are not an inline list; only used to pick
   * the default reserve. */
  actionCount?: number;
  /** Actions revealed regardless of hover (e.g. while a row menu is open). */
  alwaysShowActions?: boolean;
  /** Row as an interactive control. */
  as?: React.ElementType;
  selected?: boolean;
}

/**
 * A list row whose actions appear on hover without moving anything: the
 * actions sit over the row's end, the covered meta fades out, and the label's
 * tail fades under them through `oc-actions-mask`.
 */
export function HoverActionRow({
  children,
  leading,
  meta,
  actions,
  actionsReserve,
  actionCount: explicitActionCount,
  alwaysShowActions = false,
  as: Component = "div",
  className,
  selected,
  style,
  ...props
}: HoverActionRowProps) {
  // An inline list is counted directly; a fragment is walked into. A caller
  // that passes a component of its own names the count instead.
  const derivedCount = React.Children.toArray(actions).reduce<number>(
    (total, child) =>
      React.isValidElement(child) && child.type === React.Fragment
        ? total + React.Children.count((child.props as { children?: React.ReactNode }).children)
        : total + 1,
    0,
  );
  const actionCount = explicitActionCount ?? derivedCount;
  const reserve = actionsReserve ?? RESERVE_BY_ACTION_COUNT[Math.min(Math.max(actionCount, 1), 4) - 1] ?? 10;
  const hasActions = React.Children.count(actions) > 0 || (explicitActionCount ?? 0) > 0;

  // The mask is applied to the label only while the actions are actually
  // shown, so a row at rest keeps its full text.
  const maskClass = !hasActions
    ? undefined
    : alwaysShowActions
      ? "oc-actions-mask"
      : "group-hover/hover-row:oc-actions-mask group-has-[:focus-visible]/hover-row:oc-actions-mask";

  return (
    <Component
      data-slot="hover-action-row"
      data-selected={selected || undefined}
      className={cn(
        "group/hover-row relative flex w-full min-w-0 items-center gap-2 rounded-md px-2 py-1 typography-ui-label text-start text-foreground outline-none",
        "transition-[background-color,box-shadow] duration-150 ease-out hover:bg-interactive-hover",
        "focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)] focus-visible:ring-offset-1 focus-visible:ring-offset-transparent",
        "data-[selected=true]:bg-interactive-selection data-[selected=true]:text-interactive-selection-foreground",
        className,
      )}
      style={{ ...style, ["--oc-actions-reserve" as string]: hasActions ? `${reserve}px` : undefined }}
      {...props}
    >
      {leading ? <span data-slot="hover-action-row-leading" className="inline-flex shrink-0 items-center">{leading}</span> : null}

      <span data-slot="hover-action-row-label" className={cn("min-w-0 flex-1 truncate", maskClass)}>
        {children}
      </span>

      {meta ? (
        <span
          data-slot="hover-action-row-meta"
          className={cn(
            "shrink-0 typography-meta text-muted-foreground transition-opacity duration-150 ease-out",
            hasActions &&
              (alwaysShowActions ? "opacity-0" : "group-hover/hover-row:opacity-0 group-has-[:focus-visible]/hover-row:opacity-0"),
          )}
        >
          {meta}
        </span>
      ) : null}

      {hasActions ? (
        <span
          data-slot="hover-action-row-actions"
          className={cn(
            // Absolutely positioned over the row's end: revealing it cannot
            // change any geometry.
            "absolute inset-e-1 top-0 flex h-full items-center gap-0.5 transition-opacity duration-150 ease-out",
            alwaysShowActions ? "opacity-100" : "pointer-events-none opacity-0 group-hover/hover-row:pointer-events-auto group-hover/hover-row:opacity-100 group-has-[:focus-visible]/hover-row:pointer-events-auto group-has-[:focus-visible]/hover-row:opacity-100",
          )}
        >
          {actions}
        </span>
      ) : null}
    </Component>
  );
}
