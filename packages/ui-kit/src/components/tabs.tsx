// Kit-authored (change add-ui-kit follow-on): a scrollable tab bar with its own
// look grammar, independent of the Button. Upstream has no tabs component; a
// tab picks its selected look from `TabsVariant` — `button` (a raised pill),
// `ghost` (text-only), `shadcn` (a recessed segmented track), or `chrome`
// (top-rounded browser tabs over a baseline).
//
// The row is one horizontal scroller. When the tabs overflow it, `useScrollShadow`
// marks the scroller with data-left-scroll / data-right-scroll and the bar
// answers at the offending edge: a fade so clipped tabs read as clipped, and
// (unless `overflow` says otherwise) a chevron button that scrolls a page over.

import * as React from "react";

import { useIsRightToLeft, useUiKitStrings } from "../i18n";
import { Icon } from "../icon/Icon";
import { cn } from "../lib/utils";
import { Slot } from "./slot";
import {
  type ScrollShadowVisibility,
  useScrollShadow,
} from "./useScrollShadow";

/** Sizes keep the Button ladder's heights so tabs and buttons sit flush. */
type TabsSize = "default" | "sm" | "xs" | "lg" | "icon";

/** A tab's own look, independent of the Button grammar.
 * - `button` — the selected tab is a raised pill, the rest quiet text.
 * - `ghost` — text-only; only colour marks the selection.
 * - `shadcn` — a recessed track with the selected tab lifted as a segment.
 * - `chrome` — top-rounded browser/terminal tabs over a shared baseline. */
export type TabsVariant = "button" | "shadcn" | "chrome" | "ghost";

/** How an overflowing bar identifies itself at the clipped edges.
 * - `fade` — a gradient only; the row stays scrollable by drag/wheel.
 * - `buttons` — edge chevron buttons only.
 * - `both` — the fade and the chevron (default).
 * - `hidden` — no edge affordance at all; the bar just clips. */
export type TabsOverflow = "fade" | "buttons" | "both" | "hidden";

const tabsTriggerBase = [
  "group relative inline-flex items-center justify-center gap-2 whitespace-nowrap typography-ui-label font-medium shrink-0 select-none",
  "transition-[background-color,border-color,color,box-shadow,opacity] duration-150 ease-out outline-none",
  "disabled:pointer-events-none disabled:opacity-50",
  "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
].join(" ");

const tabsTriggerSize: Record<TabsSize, string> = {
  default: "h-8 px-3 has-[>svg]:px-2.5",
  sm: "h-7 gap-1.5 px-2.5 has-[>svg]:px-2",
  xs: "h-6 gap-1 px-2 typography-micro has-[>svg]:px-1.5",
  lg: "h-9 px-4 has-[>svg]:px-3.5",
  icon: "size-8",
};

/** Each variant owns both its selected and unselected look, so a tab never
 *  borrows a Button variant's chrome. */
const tabsTriggerLooks: Record<
  TabsVariant,
  { selected: string; unselected: string }
> = {
  button: {
    selected:
      "rounded-md oc-surface-elevated oc-raised bg-[var(--surface-2)] dark:bg-surface-elevated text-foreground",
    unselected:
      "rounded-md text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
  },
  ghost: {
    selected: "rounded-md text-foreground",
    unselected:
      "rounded-md text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
  },
  shadcn: {
    selected:
      "rounded-sm bg-[var(--surface-2)] text-foreground oc-raised",
    unselected: "rounded-sm bg-[var(--surface-1)] text-muted-foreground hover:text-foreground",
  },
  chrome: {
    selected:
      "rounded-t-lg border bg-[var(--surface-2)] border-[var(--interactive-border)] border-b-none text-foreground",
    unselected:
      "rounded-t-lg text-muted-foreground hover:bg-interactive-hover hover:text-foreground",
  },
};

/**
 * A tab trigger: unselected it takes its variant's quiet look, selected it
 * takes the raised/attached look, and the sizes mirror the Button ladder.
 * Exported so a consumer building custom tab markup (a router link, say)
 * speaks the same grammar.
 */
function tabsTriggerVariants({
  selected = false,
  variant = "button",
  size = "sm",
}: {
  selected?: boolean;
  variant?: TabsVariant;
  size?: TabsSize;
} = {}): string {
  const look = tabsTriggerLooks[variant];
  return cn(
    tabsTriggerBase,
    tabsTriggerSize[size],
    selected ? look.selected : look.unselected,
    variant === "chrome" &&
      "after:absolute after:inset-e-0 after:top-1/2 after:h-4 after:w-px after:-translate-y-1/2 after:bg-[var(--interactive-border)] after:content-[''] last:after:hidden",
    // A tab keeps its label's width and lets the bar scroll instead of
    // squishing — a squeezed tab row hides titles, overflow reveals them.
    "shrink-0",
  );
}

type TabsState = {
  selected?: string;
  select: (value: string) => void;
  size: TabsSize;
  variant: TabsVariant;
  bgColor?: string;
};

/** The changing half of the bar's context. */
const TabsStateContext = React.createContext<TabsState | null>(null);

/** The stable half: tab elements announce themselves here in DOM order, and
 * the keyboard cursor walks the registry. Kept apart from the state so a
 * selection change never re-registers (and re-orders) the tabs. */
type TabsRegistry = {
  setTab: (value: string, element: HTMLElement | null) => void;
};

const TabsRegistryContext = React.createContext<TabsRegistry | null>(null);

function useTabsState(): TabsState {
  const context = React.useContext(TabsStateContext);
  if (!context) throw new Error("Tab must be rendered inside Tabs");
  return context;
}

type TabsProps = Omit<React.HTMLAttributes<HTMLDivElement>, "onChange"> & {
  /** Controlled selection. Pair with `onValueChange`. */
  value?: string;
  /** Selection when uncontrolled. */
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  /** Size for every tab, from the Button size ladder. */
  size?: TabsSize;
  /** Look of the tabs; a tab-owned variant, `button` (raised pill) by default. */
  variant?: TabsVariant;
  /** CSS background color for the selected tab in the `chrome` variant. */
  bgColor?: string;
  /** Edge affordance when the row overflows. */
  overflow?: TabsOverflow;
  /** Extra classes for the scroller (the tablist) inside the bar. */
  tabListClassName?: string;
};

function Tabs({
  value,
  defaultValue,
  onValueChange,
  size = "sm",
  variant = "button",
  bgColor,
  overflow = "both",
  className,
  tabListClassName,
  children,
  "aria-label": ariaLabel,
  ...rest
}: TabsProps) {
  const strings = useUiKitStrings();
  const rtl = useIsRightToLeft();
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const [visibility, setVisibility] =
    React.useState<ScrollShadowVisibility>("none");
  const [uncontrolled, setUncontrolled] = React.useState(defaultValue);
  const selected = value !== undefined ? value : uncontrolled;

  // Insertion order is visual order; the keyboard cursor walks it skipping
  // disabled tabs (read off the element itself, so the registry stays stable).
  const tabs = React.useRef(new Map<string, HTMLElement>());
  const setTab = React.useCallback(
    (tabValue: string, element: HTMLElement | null) => {
      if (element) tabs.current.set(tabValue, element);
      else tabs.current.delete(tabValue);
    },
    [],
  );
  const registry = React.useMemo<TabsRegistry>(() => ({ setTab }), [setTab]);

  useScrollShadow(scrollerRef, {
    orientation: "horizontal",
    isEnabled: overflow !== "hidden",
    onVisibilityChange: setVisibility,
  });

  const select = React.useCallback(
    (next: string) => {
      if (value === undefined) setUncontrolled(next);
      onValueChange?.(next);
    },
    [value, onValueChange],
  );

  const state = React.useMemo<TabsState>(
    () => ({ selected, select, size, variant, bgColor }),
    [selected, select, size, variant, bgColor],
  );

  const enabledTabs = (): Array<[string, HTMLElement]> =>
    [...tabs.current.entries()].filter(
      ([, el]) =>
        !(el as HTMLButtonElement).disabled &&
        el.getAttribute("aria-disabled") !== "true",
    );

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
    const list = enabledTabs();
    if (list.length === 0) return;
    event.preventDefault();

    const source = list.findIndex(([, el]) => el === event.target);
    let index: number;
    if (event.key === "Home") index = 0;
    else if (event.key === "End") index = list.length - 1;
    else {
      // The inline axis is physical here: in a right-to-left bar the tab after
      // the cursor sits to its left.
      const forward = (event.key === "ArrowRight") !== rtl;
      index =
        source < 0
          ? 0
          : (source + (forward ? 1 : -1) + list.length) % list.length;
    }
    const [tabValue, el] = list[index];
    el.focus();
    // Automatic activation: moving the cursor selects, like a browser tab strip.
    select(tabValue);
  };

  const hasStart = visibility === "left" || visibility === "both";
  const hasEnd = visibility === "right" || visibility === "both";
  const showFade = overflow === "fade" || overflow === "both";
  const showButtons = overflow === "buttons" || overflow === "both";

  // The tablist itself carries the variant's shared chrome: a recessed band for
  // the segmented `shadcn` look, a baseline for `chrome`'s browser tabs.
  const listVariantClasses =
    variant === "shadcn"
      ? "rounded-lg  p-1"
      : variant === "chrome"
        ? "items-end gap-0 border-[var(--interactive-border)]"
        : "";

  const scrollByPage = (toward: "start" | "end") => {
    const el = scrollerRef.current;
    if (!el) return;
    // `start`/`end` are inline edges; scrollBy's axis is physical.
    const towardEndIsRight = !rtl;
    const sign = (toward === "end") === towardEndIsRight ? 1 : -1;
    el.scrollBy({ left: sign * el.clientWidth * 0.8, behavior: "smooth" });
  };

  const edge = (side: "start" | "end") => {
    const overflowing = side === "start" ? hasStart : hasEnd;
    if (overflow === "hidden" || !overflowing) return null;
    return (
      <div
        data-slot="tabs-edge"
        data-side={side}
        className={cn(
          "pointer-events-none absolute inset-y-0 z-10 flex w-14 items-center",
          side === "start" ? "inset-s-0" : "inset-e-0 justify-end",
          // Both fades run along the inline axis, so they flip with the layout.
          showFade &&
            (side === "start"
              ? // Opaque at the bar's start edge, clearing toward its middle.
                "bg-[linear-gradient(var(--oc-to-inline-end),var(--tabs-edge-color,var(--background))_30%,transparent_92%)]"
              : // Opaque at the bar's end edge, clearing toward its middle.
                "bg-[linear-gradient(var(--oc-to-inline-end),transparent_8%,var(--tabs-edge-color,var(--background))_70%)]"),
        )}
      >
        {showButtons && (
          <button
            type="button"
            data-slot="tabs-edge-button"
            aria-label={
              side === "start"
                ? strings.tabs.scrollBack
                : strings.tabs.scrollForward
            }
            onClick={() => scrollByPage(side)}
            className={cn(
              "pointer-events-auto oc-raised m-0.5 inline-flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full",
              "oc-surface-elevated oc-raised border border-[var(--interactive-border)] bg-[var(--surface-background)] text-muted-foreground",
              "transition-colors duration-150 ease-out",
              "hover:[background-image:linear-gradient(var(--interactive-hover),var(--interactive-hover))] hover:text-foreground",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--interactive-focus-ring)]",
              "[&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0",
            )}
          >
            <Icon name={side === "start" ? "arrow-left-s" : "arrow-right-s"} />
          </button>
        )}
      </div>
    );
  };

  return (
    <TabsRegistryContext.Provider value={registry}>
      <TabsStateContext.Provider value={state}>
        <div
          data-slot="tabs"
          className={cn("relative flex min-w-0", className)}
          {...rest}
        >
          {edge("start")}
          <div
            ref={scrollerRef}
            data-slot="tabs-list"
            role="tablist"
            aria-label={ariaLabel ?? strings.tabs.listLabel}
            data-orientation="horizontal"
            onKeyDown={onKeyDown}
            className={cn(
              // The kit's scrollbar preset class hides the native bar; the row
              // glides one notch at a time under the wheel.
              "overlay-scrollbar-target flex w-full items-center gap-1 overflow-x-auto scroll-smooth overscroll-x-contain",
              listVariantClasses,
              tabListClassName,
            )}
          >
            {children}
          </div>
          {edge("end")}
        </div>
      </TabsStateContext.Provider>
    </TabsRegistryContext.Provider>
  );
}

type TabProps = Omit<React.ComponentProps<"button">, "role"> & {
  /** Identifies this tab in the bar's value. */
  value: string;
  /** Renders the tab's classes and behaviour onto a child element (a link). */
  asChild?: boolean;
};

function Tab({
  value,
  className,
  asChild = false,
  disabled,
  children,
  onClick,
  style,
  ...props
}: TabProps) {
  const { selected: current, select, size, variant, bgColor } = useTabsState();
  const registry = React.useContext(TabsRegistryContext)!;
  const selected = current === value;
  const elementRef = React.useRef<HTMLElement | null>(null);

  // The identity of this callback only depends on mount identity, so selecting
  // a tab never detaches and re-attaches (and re-sorts) the registry.
  const setRef = React.useCallback(
    (element: HTMLElement | null) => {
      elementRef.current = element;
      registry.setTab(value, element);
    },
    [registry, value],
  );

  // Keep the current tab visible: selecting (or arrowing to) a tab hidden past
  // an edge brings it back into the bar.
  React.useEffect(() => {
    if (selected && typeof elementRef.current?.scrollIntoView === "function") {
      elementRef.current.scrollIntoView({
        inline: "nearest",
        block: "nearest",
      });
    }
  }, [selected]);

  const Comp = asChild ? Slot : "button";
  const typeProps = asChild ? {} : { type: "button" as const, disabled };

  return (
    <Comp
      ref={setRef}
      data-slot="tab"
      data-tab-value={value}
      role="tab"
      aria-selected={selected}
      aria-disabled={disabled || undefined}
      tabIndex={selected ? 0 : -1}
      className={cn(
        tabsTriggerVariants({ selected, variant, size }),
        className,
      )}
      style={
        variant === "chrome" && selected && bgColor
          ? { backgroundColor: bgColor, ...style }
          : style
      }
      onClick={(event: React.MouseEvent<HTMLElement>) => {
        if (disabled) {
          event.preventDefault();
          return;
        }
        select(value);
        onClick?.(event as React.MouseEvent<HTMLButtonElement>);
      }}
      {...typeProps}
      {...props}
    >
      {children}
    </Comp>
  );
}

export { Tab, type TabProps, Tabs, type TabsProps, tabsTriggerVariants };
