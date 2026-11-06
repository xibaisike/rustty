// Surface exemplar, kit-authored: the VSCode sidebar grammar — several
// collapsible views sharing one height-bounded panel, after
// https://code.visualstudio.com/api/ux-guidelines/views and
// https://code.visualstudio.com/api/ux-guidelines/sidebars .
//
// The model (a SplitView reduced to a grammar):
//   - a 36px header row opens the panel: its title on the start edge, the
//     caller's view-container actions and the panel's own "…" button on the
//     end edge;
//   - the "…" menu shows and hides views. It is there by default while the
//     panel holds more than one section (the sidebar toolbar rule), and it
//     stays reachable while views are hidden so they can come back;
//   - a collapsed section is its header only;
//   - expanded sections split the panel's leftover height by weight
//     (default 1, so equal shares) and each body scrolls inside its share —
//     the panel is never the scroller while the shares fit;
//   - when the panel cannot fit even the sections' minimum heights, the
//     whole stack scrolls inside the panel instead;
//   - the sash between two sections rebalances their shares zero-sum
//     (drag it, or focus it and use Arrow keys; double-click or Enter
//     resets the pair to its initial weights). Its line is the border
//     colour at rest and turns the info blue on hover, focus, or drag,
//     like VSCode's sash;
//   - a toggle commits in one frame: sections neither animate height nor
//     cross-fade, because a transitioned body stays mounted while Base UI
//     plays it, and a collapsed section would size to that body's content
//     instead of its header — the stack jumps and snaps back.
//
// State ownership mirrors the kit's seams: collapse state lives in each
// section (base-ui Collapsible — `open` / `defaultOpen` / `onOpenChange`),
// share weights live in the panel (uncontrolled by default; `weights` +
// `onWeightsChange` to persist a user's layout or control it outright), and
// the hidden set does too (`hiddenSections` + `onHiddenSectionsChange`).
import { Collapsible } from "@base-ui/react/collapsible";
import * as React from "react";

import { Button } from "../components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "../components/dropdown-menu";
import { ScrollableOverlay } from "../components/ScrollableOverlay";
import { useUiKitStrings } from "../i18n";
import { Icon } from "../icon/Icon";
import { cn } from "../lib/utils";

/** Smallest height a sash may drag an expanded section down to. */
const SECTION_MIN_HEIGHT_PX = 56;
/** Arrow keys on a sash move the boundary by this much per press. */
const SASH_KEYBOARD_STEP_PX = 16;

type WeightRecord = Record<string, number>;

interface SectionedPanelContextValue {
  /** The panel root; sashes and snapshots resolve sections under it. */
  rootRef: React.RefObject<HTMLDivElement | null>;
  /**
   * A section's current share: the controlled record first, then the
   * panel's internal record, then the section's own `weight`.
   */
  weightOf: (id: string, fallback: number) => number;
  /** Fold `change` into the record and offer the whole thing back up. */
  applyWeights: (change: WeightRecord) => void;
}

const SectionedPanelContext =
  React.createContext<SectionedPanelContextValue | null>(null);

function useSectionedPanel(): SectionedPanelContextValue | null {
  return React.useContext(SectionedPanelContext);
}

/** The section id a DOM element stands for, if any. */
function sectionIdOf(element: Element): string | null {
  return element instanceof HTMLElement
    ? (element.dataset.sectionId ?? null)
    : null;
}

/**
 * A section's initial weight rides on its root element, so sashes and the
 * panel's snapshot can read it without the panel knowing its children at
 * render time: sections may toggle between renders and the sash resolves
 * its neighbors when it is engaged, not when it mounts.
 */
function initialWeightOf(element: HTMLElement): number {
  const parsed = Number(element.dataset.initialWeight);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

/**
 * The nearest expanded section in one direction. `data-open` is base-ui's
 * marker, so collapsed sections are skipped whoever owns their state: a
 * sash always acts on the two sections it visually sits between.
 */
function nearestExpandedSection(
  start: Element,
  direction: "previous" | "next",
): HTMLElement | null {
  let sibling =
    direction === "previous"
      ? start.previousElementSibling
      : start.nextElementSibling;
  while (sibling) {
    if (
      sibling instanceof HTMLElement &&
      sibling.dataset.sectionId &&
      sibling.hasAttribute("data-open")
    ) {
      return sibling;
    }
    sibling =
      direction === "previous"
        ? sibling.previousElementSibling
        : sibling.nextElementSibling;
  }
  return null;
}

/**
 * Move a boundary by `deltaY` pixels of body height, zero-sum: whatever
 * the first section gains the second loses. The two keep their combined
 * weight, only its ratio moves, and the boundary never passes either
 * section's minimum height.
 */
function rebalancedPair(
  weights: readonly [number, number],
  sizes: readonly [number, number],
  deltaY: number,
): readonly [number, number] {
  const pairPx = sizes[0] + sizes[1];
  const pairWeight = weights[0] + weights[1];
  if (pairPx <= 0 || pairWeight <= 0) return weights;
  const nextBeforePx = Math.min(
    pairPx - SECTION_MIN_HEIGHT_PX,
    Math.max(SECTION_MIN_HEIGHT_PX, sizes[0] + deltaY),
  );
  const nextBeforeWeight = (pairWeight * nextBeforePx) / pairPx;
  return [nextBeforeWeight, pairWeight - nextBeforeWeight];
}

/** Both sections of the pair a sash sits between, with shares resolved. */
function resolvePair(element: HTMLElement, panel: SectionedPanelContextValue) {
  const before = nearestExpandedSection(element, "previous");
  const after = nearestExpandedSection(element, "next");
  if (!before || !after) return null;
  const beforeId = sectionIdOf(before);
  const afterId = sectionIdOf(after);
  if (!beforeId || !afterId) return null;
  return {
    beforeId,
    afterId,
    initial: [initialWeightOf(before), initialWeightOf(after)] as const,
    weights: [
      panel.weightOf(beforeId, initialWeightOf(before)),
      panel.weightOf(afterId, initialWeightOf(after)),
    ] as const,
    sizes: [
      before.getBoundingClientRect().height,
      after.getBoundingClientRect().height,
    ] as const,
  };
}

/** The draggable boundary between two sections. Not exported: the panel
 * interleaves sashes itself, one between every two of its children. */
function SectionSash({ label }: { label: string }) {
  const panel = useSectionedPanel();
  const elementRef = React.useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = React.useState(false);
  const [valueNow, setValueNow] = React.useState<number | undefined>();
  const [pairless, setPairless] = React.useState(false);
  const dragRef = React.useRef<{
    pointerId: number;
    startY: number;
    pair: NonNullable<ReturnType<typeof resolvePair>>;
  } | null>(null);
  // Resolved once the sash is engaged; live drag measures belong to the
  // drag itself (`applyWeights` below) and must not re-tip the handlers.
  const panelRef = React.useRef(panel);
  panelRef.current = panel;

  const announce = React.useCallback(
    (weights: readonly [number, number] | null) => {
      if (!weights || weights[0] + weights[1] <= 0) {
        setValueNow(undefined);
        return;
      }
      setValueNow(Math.round((100 * weights[0]) / (weights[0] + weights[1])));
    },
    [],
  );

  /** Recompute the announced share and the inert flag from the live DOM. */
  const refresh = React.useCallback(
    (element: HTMLElement) => {
      const current = panelRef.current;
      const pair = current ? resolvePair(element, current) : null;
      setPairless(!pair);
      announce(pair?.weights ?? null);
      return pair;
    },
    [announce],
  );

  // A weights commit re-tips the context identity; re-announce if this
  // sash holds focus (arrow-key moves already announce through applyMove).
  React.useEffect(() => {
    if (elementRef.current && elementRef.current === document.activeElement) {
      refresh(elementRef.current);
    }
    // biome-ignore lint/correctness/useExhaustiveDependencies: `panel` is
    // the commit signal — the context object changes identity on every
    // weights update, and that is exactly when a focused sash re-announces.
  }, [refresh, panel]);

  const applyMove = React.useCallback(
    (
      pair: NonNullable<ReturnType<typeof resolvePair>>,
      sizes: readonly [number, number],
      deltaY: number,
    ) => {
      const next = rebalancedPair(pair.weights, sizes, deltaY);
      if (next === pair.weights) return;
      panelRef.current?.applyWeights({
        [pair.beforeId]: next[0],
        [pair.afterId]: next[1],
      });
      announce(next);
    },
    [announce],
  );

  const resetPair = React.useCallback(
    (element: HTMLElement) => {
      const pair = refresh(element);
      if (!pair) return;
      panelRef.current?.applyWeights({
        [pair.beforeId]: pair.initial[0],
        [pair.afterId]: pair.initial[1],
      });
      announce(
        pair.initial[0] === 0 ? null : [pair.initial[0], pair.initial[1]],
      );
    },
    [announce, refresh],
  );

  return (
    <div
      ref={elementRef}
      data-slot="sectioned-panel-sash"
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={valueNow}
      aria-disabled={pairless || undefined}
      tabIndex={pairless ? -1 : 0}
      data-dragging={dragging || undefined}
      className={cn(
        "group/section-sash relative h-1 flex-none cursor-row-resize touch-none select-none outline-none",
        "aria-disabled:cursor-default",
      )}
      onFocus={(event) => refresh(event.currentTarget)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        const pair = refresh(event.currentTarget);
        if (!panelRef.current || !pair) return;
        dragRef.current = {
          pointerId: event.pointerId,
          startY: event.clientY,
          pair,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
        setDragging(true);
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag || event.pointerId !== drag.pointerId) return;
        applyMove(drag.pair, drag.pair.sizes, event.clientY - drag.startY);
      }}
      onPointerUp={(event) => {
        if (dragRef.current?.pointerId !== event.pointerId) return;
        dragRef.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setDragging(false);
      }}
      onLostPointerCapture={() => {
        dragRef.current = null;
        setDragging(false);
      }}
      onDoubleClick={(event) => resetPair(event.currentTarget)}
      onKeyDown={(event) => {
        if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
          if (event.key === "Enter") {
            event.preventDefault();
            resetPair(event.currentTarget);
          }
          return;
        }
        event.preventDefault();
        const pair = refresh(event.currentTarget);
        if (!pair) return;
        applyMove(
          pair,
          pair.sizes,
          event.key === "ArrowDown"
            ? SASH_KEYBOARD_STEP_PX
            : -SASH_KEYBOARD_STEP_PX,
        );
      }}
    >
      {/* the sash line: border-coloured at rest, VSCode blue while hovered,
          dragged, or focused with the keyboard */}
      <div
        className={cn(
          "absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-[var(--border)]",
          "transition-colors duration-150 ease-out motion-reduce:transition-none",
          "group-hover/section-sash:bg-[var(--status-info)]",
          "group-focus-visible/section-sash:bg-[var(--status-info)]",
          "group-data-[dragging]/section-sash:bg-[var(--status-info)]",
        )}
      />
    </div>
  );
}

/** A panel child that is one of its sections — the menu reads its props. */
type SectionElement = React.ReactElement<SectionedPanelSectionProps>;

function isSectionElement(child: React.ReactNode): child is SectionElement {
  return React.isValidElement(child) && child.type === SectionedPanelSection;
}

export interface SectionedPanelProps
  extends Omit<React.ComponentProps<"div">, "title"> {
  /** Panel title, at the start of the 36px header row. */
  title?: React.ReactNode;
  /**
   * View-container actions at the header row's end, before the "…" menu (new
   * file, refresh, collapse all). Keep to a few, per the sidebars guidelines.
   */
  actions?: React.ReactNode;
  /**
   * Render the "…" menu that shows and hides views. Defaults to true; per
   * the sidebar toolbar rule it appears only while the panel holds more than
   * one section, and it stays reachable while views are hidden.
   */
  showSectionMenu?: boolean;
  /**
   * Controlled hidden views by section id. Pair with
   * `onHiddenSectionsChange`; omitted, the menu owns the state.
   */
  hiddenSections?: readonly string[];
  /** Views hidden before any menu interaction. */
  defaultHiddenSections?: readonly string[];
  /**
   * Called after a menu toggle with every hidden section id, in child order —
   * persist it to restore the arrangement, or feed it into `hiddenSections`.
   */
  onHiddenSectionsChange?: (hidden: readonly string[]) => void;
  /**
   * Controlled share weights by section id. Pair with `onWeightsChange`;
   * sections absent from the record fall back to their own `weight`.
   */
  weights?: WeightRecord;
  /**
   * Called after a sash rebalance or reset with the full resolved record —
   * persist it to restore a user's layout, or feed it back into `weights`.
   */
  onWeightsChange?: (weights: WeightRecord) => void;
  /** Extra classes for the scrolling stack that holds sections and sashes. */
  bodyClassName?: string;
  /** The sections. Direct children only — a sash goes between every two. */
  children?: React.ReactNode;
}

/**
 * One height-bounded panel holding every section: the header row (title,
 * view-container actions, the "…" show/hide menu) over the stack of section
 * headers, bodies and sashes. It draws its own header row, so it does not
 * need `PanelChrome` around it — give it a definite height from its parent (a
 * sized flex column); heights in `height: auto` contexts open sections at
 * zero body size.
 */
export function SectionedPanel({
  title,
  actions,
  showSectionMenu = true,
  hiddenSections,
  defaultHiddenSections,
  onHiddenSectionsChange,
  weights,
  onWeightsChange,
  className,
  bodyClassName,
  children,
  ...props
}: SectionedPanelProps) {
  const strings = useUiKitStrings();
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const [internalWeights, setInternalWeights] = React.useState<WeightRecord>(
    {},
  );
  const [internalHidden, setInternalHidden] = React.useState<readonly string[]>(
    () => defaultHiddenSections ?? [],
  );

  const applyWeights = React.useCallback(
    (change: WeightRecord) => {
      setInternalWeights((current) => ({ ...current, ...change }));
      const root = rootRef.current;
      if (!onWeightsChange || !root) return;
      // The callback tells the whole story, not just the moved pair — but
      // only this panel's own sections, a nested panel reports its own.
      const snapshot: WeightRecord = {};
      for (const section of root.querySelectorAll<HTMLElement>(
        "[data-section-id]",
      )) {
        if (section.closest("[data-slot='sectioned-panel']") !== root) {
          continue;
        }
        const id = section.dataset.sectionId;
        if (!id) continue;
        snapshot[id] =
          change[id] ??
          weights?.[id] ??
          internalWeights[id] ??
          initialWeightOf(section);
      }
      onWeightsChange(snapshot);
    },
    [onWeightsChange, weights, internalWeights],
  );

  const context = React.useMemo<SectionedPanelContextValue>(
    () => ({
      rootRef,
      weightOf: (id, fallback) =>
        weights?.[id] ?? internalWeights[id] ?? fallback,
      applyWeights,
    }),
    [weights, internalWeights, applyWeights],
  );

  const items = React.Children.toArray(children);
  const sections = items.filter(isSectionElement);
  const hidden = hiddenSections ?? internalHidden;
  const hiddenSet = React.useMemo(() => new Set(hidden), [hidden]);

  const setSectionHidden = React.useCallback(
    (id: string, shouldHide: boolean) => {
      const next = new Set(hiddenSet);
      if (shouldHide) next.add(id);
      else next.delete(id);
      // Report every section in child order, so a persisted list survives the
      // menu toggling several views and never names a section that left.
      const nextHidden = sections
        .map((section) => section.props.id)
        .filter((sectionId) => next.has(sectionId));
      if (hiddenSections === undefined) setInternalHidden(nextHidden);
      onHiddenSectionsChange?.(nextHidden);
    },
    [hiddenSet, hiddenSections, onHiddenSectionsChange, sections],
  );

  const visibleItems = items.filter(
    (child) => !isSectionElement(child) || !hiddenSet.has(child.props.id),
  );
  const showMenu = showSectionMenu && sections.length > 1;
  const showHeader = title != null || actions != null || showMenu;

  return (
    <SectionedPanelContext.Provider value={context}>
      <div
        ref={rootRef}
        data-slot="sectioned-panel"
        className={cn("flex h-full min-h-0 w-full flex-col", className)}
        {...props}
      >
        {showHeader ? (
          <header
            data-slot="sectioned-panel-header"
            className="flex h-9 shrink-0 items-center gap-2 px-3 typography-ui-label text-foreground"
          >
            {title != null ? (
              <h2
                data-slot="sectioned-panel-title"
                className="min-w-0 flex-1 truncate font-medium"
              >
                {title}
              </h2>
            ) : (
              <span
                data-slot="sectioned-panel-title-spacer"
                className="min-w-0 flex-1"
              />
            )}
            {actions != null ? (
              <div
                data-slot="sectioned-panel-actions"
                className="flex shrink-0 items-center gap-1"
              >
                {actions}
              </div>
            ) : null}
            {showMenu ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    size="xs"
                    variant="ghost"
                    aria-label={strings.showViews}
                    title={strings.showViews}
                  >
                    <Icon name="more" className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={4}
                  className="min-w-44"
                >
                  {sections.map((section) => (
                    <DropdownMenuCheckboxItem
                      key={section.props.id}
                      checked={!hiddenSet.has(section.props.id)}
                      onCheckedChange={(checked) =>
                        setSectionHidden(section.props.id, !checked)
                      }
                    >
                      {section.props.title}
                    </DropdownMenuCheckboxItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </header>
        ) : null}
        <ScrollableOverlay
          disableHorizontal
          preventOverscroll
          // The stack crosses the overflow threshold whenever a section
          // collapses or expands; reserving the thumb's gutter keeps the
          // panel from shifting sideways a frame after each toggle.
          outerClassName="flex-1 overlay-scrollbar-wrapper--stable-gutter"
          className={cn("flex flex-col", bodyClassName)}
        >
          {visibleItems.map((child, index) => (
            <React.Fragment key={(child as React.ReactElement).key ?? index}>
              {index > 0 ? <SectionSash label={strings.resizeSection} /> : null}
              {child}
            </React.Fragment>
          ))}
        </ScrollableOverlay>
      </div>
    </SectionedPanelContext.Provider>
  );
}

export interface SectionedPanelSectionProps
  extends Omit<React.ComponentProps<"div">, "title"> {
  /** Stable key shared with the panel's weight record. */
  id: string;
  /**
   * Header label. The guidelines ask for short names; the chrome reads it
   * uppercased, like VSCode's pane headers.
   */
  title: React.ReactNode;
  /** A count or marker pill at the header's end (VSCode's view badge). */
  badge?: React.ReactNode;
  /**
   * View actions: the view's own toolbar, revealed over the header's end on
   * hover/focus. Keep to three or fewer, per the views guidelines — the
   * kit's product icons fit alongside native chrome, and any SVG (e.g. a
   * `Button` with an inline `<svg>`) is accepted as well.
   */
  actions?: React.ReactNode;
  /**
   * Initial share of the panel's leftover height (default 1); also the
   * target of the sash's double-click/Enter reset.
   */
  weight?: number;
  /** Controlled collapse. Pair with `onOpenChange`. */
  open?: boolean;
  /** Starts expanded (default) when uncontrolled. */
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Extra classes on the section's header row. */
  headerClassName?: string;
  /** Extra classes on the section's body scroller. */
  bodyClassName?: string;
  children?: React.ReactNode;
}

/**
 * One view inside the panel: a 22px header (twisty, uppercased label,
 * optional badge and hover actions) over a body that scrolls inside the
 * section's share of the panel. A collapsed section is its header only.
 * Rendered outside a `SectionedPanel` it sizes to its content instead.
 */
export function SectionedPanelSection({
  id,
  title,
  badge,
  actions,
  weight = 1,
  open,
  defaultOpen = true,
  onOpenChange,
  className,
  headerClassName,
  bodyClassName,
  children,
  ...props
}: SectionedPanelSectionProps) {
  const panel = useSectionedPanel();
  const resolvedWeight = panel ? panel.weightOf(id, weight) : weight;
  const hasActions = React.Children.count(actions) > 0;

  return (
    <Collapsible.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={(next) => onOpenChange?.(next)}
      data-slot="sectioned-panel-section"
      data-section-id={id}
      data-initial-weight={weight}
      className={(state) =>
        cn(
          "flex min-h-0 flex-col",
          state.open && panel ? "min-h-14" : undefined,
          state.open ? undefined : "flex-none",
          className,
        )
      }
      style={(state) =>
        state.open && panel
          ? { flexGrow: resolvedWeight, flexShrink: 1, flexBasis: "0%" }
          : undefined
      }
      {...props}
    >
      <div
        data-slot="sectioned-panel-section-header"
        role="heading"
        aria-level={3}
        className={cn(
          "group/section-header relative flex h-[22px] flex-none items-center text-muted-foreground",
          headerClassName,
        )}
      >
        <Collapsible.Trigger
          data-slot="sectioned-panel-section-trigger"
          className={cn(
            "group/section-trigger flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1 ps-1.5 pe-2 text-start outline-none",
            "typography-micro font-semibold uppercase",
            "transition-colors duration-150 ease-out hover:text-foreground",
            "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--interactive-focus-ring)]",
          )}
        >
          <Icon
            name="arrow-right-s"
            className={cn(
              "size-3 shrink-0 transition-transform duration-150 ease-out motion-reduce:transition-none",
              "group-data-[panel-open]/section-trigger:rotate-90",
            )}
          />
          <span
            data-slot="sectioned-panel-section-title"
            className="min-w-0 flex-1 truncate"
          >
            {title}
          </span>
          {badge != null ? (
            <span
              data-slot="sectioned-panel-section-badge"
              className={cn(
                "flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-muted-foreground/15 px-1 typography-micro leading-none text-muted-foreground transition-opacity duration-150 ease-out",
                hasActions &&
                  "group-hover/section-header:opacity-0 group-has-[:focus-visible]/section-header:opacity-0",
              )}
            >
              {badge}
            </span>
          ) : null}
        </Collapsible.Trigger>
        {hasActions ? (
          <div
            data-slot="sectioned-panel-section-actions"
            className={cn(
              // Over the header's end, never in flow: revealing it cannot
              // change any geometry (the kit's hover-action grammar).
              "pointer-events-none absolute inset-e-1 top-0 flex h-full items-center gap-0.5 opacity-0 transition-opacity duration-150 ease-out",
              "group-hover/section-header:pointer-events-auto group-hover/section-header:opacity-100",
              "group-has-[:focus-visible]/section-header:pointer-events-auto group-has-[:focus-visible]/section-header:opacity-100",
            )}
          >
            {actions}
          </div>
        ) : null}
      </div>
      {/* No transition on the body, on purpose. While a CSS transition runs,
          Base UI keeps the closing panel mounted, and a collapsed section
          then sizes to its body's content instead of its header — the whole
          stack jumps down and snaps back. The kit's motion grammar never
          transitions layout, so the collapse and expand commit in one frame,
          the way VSCode's views do. */}
      <Collapsible.Panel
        data-slot="sectioned-panel-section-content"
        className="flex min-h-0 flex-1 flex-col"
      >
        <ScrollableOverlay
          disableHorizontal
          preventOverscroll
          // A section's share crosses the overflow threshold as its siblings
          // toggle; reserve the gutter so its content never slides sideways.
          outerClassName="flex-1 min-h-0 overlay-scrollbar-wrapper--stable-gutter"
          className={bodyClassName}
        >
          {children}
        </ScrollableOverlay>
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}
