// derived from: ttyx/packages/app/src/dock/components/shell/DockShell.tsx @ 15aff70
// and ttyx/packages/app/src/dock/components/shell/shell.scss @ 15aff70
// Adaptations: every piece of state becomes a controlled slot or signal
// (design D1 of extract-dock-layout-into-ui-kit): the caller renders the
// sidebar, zones, center header and narrow overlay as elements and hands them
// in; the context rail is the shell's default right column — its props pass
// through the shell as DockContextRailProps and `rightColumn` overrides the
// whole column. The shell composes the layout and guards which chrome exists
// in each mode (wide vs narrow).
// provenance: extract-dock-layout-into-ui-kit (openspec)
import type { ReactNode, Ref } from "react";
import { useUiKitStrings } from "../../i18n";
import { Icon } from "../../icon/Icon";
import { cn } from "../../lib/utils";
import {
  DockContextRail,
  type DockContextRailProps,
} from "./dock-context-rail";

/** The narrow-viewport drawer: a zone surface or the sessions panel. */
export interface DockShellNarrowOverlay {
  /** The drawer is open. */
  open: boolean;
  /** Which rail hosts the content; `right` adds the `--right` chrome class. */
  side?: "left" | "right";
  /** Drawer content (a zone surface or the sessions panel). */
  content: ReactNode;
  /** Click on the backdrop (the caller's close-overlay action). */
  onBackdropClick?: () => void;
}

/** The rail's lit set when the caller lights nothing: the default rail's
 * fallback. Read-only, so the rail can only query it. */
const EMPTY_LIT_IDS: ReadonlySet<string> = new Set();
/** The default rail's toggle when the caller wired none (an inert strip). */
const NOOP_TOGGLE = () => {};

/**
 * The dock shell's props: `DockContextRailProps` pass through the shell into
 * the default right column, plus the shell's own composition slots. The rail
 * props are required only when the shell owns the rail (`rightColumn` unset);
 * without items the default simply renders an empty strip.
 */
export type DockShellProps = Partial<DockContextRailProps> & {
  /** Narrow viewport: zones collapse into an overlay drawer; the wide layout
   * and its sidebar/cluster chrome do not render, and the context rail lies
   * along the shell's bottom edge, horizontal (its `narrow` form). */
  narrow?: boolean;
  /** Reservation marker the persistent sidebar toggle reads
   * (`data-cluster-reserve`). `null` omits the attribute (the sidebar's own
   * strip reserves it). */
  clusterReserve?: string | null;
  /** Session sidebar element (wide layout; with its content). */
  sidebar?: ReactNode;
  /** Persistent sidebar-toggle chrome, rendered outside the sidebar column so
   * a sidebar toggle never re-mounts it. */
  clusterChrome?: ReactNode;
  /** Header strip above the center host (the mixed host tabs). */
  centerHeader?: ReactNode;
  /** Host ref the center's pane portals into. */
  centerHostRef?: Ref<HTMLDivElement>;
  /** Overlay over the empty center host (welcome). `null` hides it. */
  centerWelcome?: ReactNode;
  /** Left zone element, rendered as the row's first child. */
  leftZone?: ReactNode;
  /** Bottom zone element, rendered inside the workspace column. */
  bottomZone?: ReactNode;
  /** Left zone's floating hover-preview card (row-level sibling). */
  leftPeek?: ReactNode;
  /** Bottom zone's floating hover-preview card (inside the workspace column). */
  bottomPeek?: ReactNode;
  /** The right column, used verbatim when the caller composes it itself.
   * Omitted (the default): the shell places `DockContextRail` there, fed by
   * the pass-through rail props, with the shell's children docked beside the
   * strip as the rail's children. On a narrow viewport the shell places the
   * column along its bottom edge and the strip runs horizontally — the
   * default rail flips with `narrow`; a caller-built column composes its own
   * narrow rail. */
  rightColumn?: ReactNode;
  /** The default context rail's docked content — the right zone element and
   * its peek card — fused with the strip into one surface. The rail's
   * children, so they only render while the shell owns the rail
   * (`rightColumn` unset). */
  children?: ReactNode;
  /** Accessible name of the narrow-viewport hamburger. */
  hamburgerLabel?: string;
  /** Hamburger toggle (narrow viewport). */
  onToggleDrawer?: () => void;
  /** Narrow-viewport drawer, or `null` while closed. */
  overlay?: DockShellNarrowOverlay | null;
  /** Extra wide-row chrome, typically the controlled drop overlay. Mounted
   * immediately after the workspace row so its zone hit boxes share the
   * shell's coordinate space; excluded from the narrow layout. The fit
   * arbiter mounts here as well. */
  rowSiblings?: ReactNode;
  /** The shell's floor chrome (`DockStatusBar`), beneath the workspace row —
   * and beneath the horizontal rail on a narrow viewport. Outside the zone
   * system: chrome, not a surface. Omitted renders nothing. */
  statusBar?: ReactNode;
  /** Chrome rendered last: pane portal anchors mount after the zone frames
   * (the frames register their bodies first), plus app palettes. */
  afterRow?: ReactNode;
  /** Floating zone cards (`DockZoneFrame variant="floating"`) — one or more,
   * as siblings or in a fragment — mounted at the shell root in a
   * `display: contents` layer, so they overlay every region while still
   * living inside the shell's layout and context. Their stacking order follows
   * the last card the user pressed or focused. */
  floatingZones?: ReactNode;
  /** The floating floor — `DockFloatingBar` with the minimized zones —
   * mounted in the same layer as `floatingZones`. */
  floatingBar?: ReactNode;
  className?: string;
};

/**
 * The dock shell: session sidebar, left zone, workspace column with the center
 * and the bottom zone — and the right column, where the context rail lives by
 * default: the shell composes `DockContextRail` from the pass-through rail
 * props and docks its children (the right zone and its peek card) beside the
 * strip as one fused surface. A caller-built `rightColumn` overrides the
 * default. On a narrow viewport the chrome reduces to the center with the
 * hamburger drawer hosting one zone surface at a time, and the context rail
 * resting along the shell's bottom edge in its horizontal form. Floating zone
 * cards and their minimized pill bar ("the floating floor") enter through
 * `floatingZones`/`floatingBar`, mounted in a layout-neutral layer at the
 * shell root. Pure layout: the caller renders each remaining region as an
 * element and the shell composes the row, keeps DOM regression anchors
 * (`data-workspace-row`, `data-workspace-dock`, `data-center-host`,
 * `data-welcome-overlay`), and adds the glass tier to the workspace column.
 */
export function DockShell({
  narrow = false,
  clusterReserve = null,
  sidebar,
  clusterChrome,
  centerHeader,
  centerHostRef,
  centerWelcome,
  leftZone,
  bottomZone,
  leftPeek,
  bottomPeek,
  rightColumn,
  // DockContextRail pass-through: the default right column's data and intents.
  items = [],
  litIds = EMPTY_LIT_IDS,
  onToggle = NOOP_TOGGLE,
  onReorderItem,
  onZoneDragStart,
  onZoneDragEnd,
  onZoneDragCancel,
  onMoveToZone,
  footer,
  showOrderNumbers = false,
  onHoverItem,
  onLeaveItems,
  peekedId = null,
  children,
  hamburgerLabel,
  onToggleDrawer,
  overlay,
  rowSiblings,
  statusBar,
  afterRow,
  floatingZones,
  floatingBar,
  className,
}: DockShellProps) {
  const strings = useUiKitStrings();

  // The workspace center: the header strip above the host the active pane
  // portals into, and the welcome overlay while the host shows nothing.
  const center = (
    <>
      {centerHeader}
      <div className="ttyd-center">
        <div
          ref={centerHostRef}
          className="ttyd-center-host"
          data-center-host=""
        />
        {centerWelcome ? (
          <div className="ttyd-center-welcome" data-welcome-overlay="">
            {centerWelcome}
          </div>
        ) : null}
      </div>
    </>
  );

  // The default right column: the context rail fed by the pass-through props,
  // docking the shell's children (the right zone and its peek card) beside the
  // strip so panel and rail read as one fused surface. On a narrow viewport
  // the rail turns horizontal along the shell's floor and hosts nothing beside
  // it — zones do not render in narrow.
  const defaultRightColumn = (
    <DockContextRail
      narrow={narrow}
      items={items}
      litIds={litIds}
      onToggle={onToggle}
      onReorderItem={onReorderItem}
      onZoneDragStart={onZoneDragStart}
      onZoneDragEnd={onZoneDragEnd}
      onZoneDragCancel={onZoneDragCancel}
      onMoveToZone={onMoveToZone}
      footer={footer}
      showOrderNumbers={showOrderNumbers}
      onHoverItem={onHoverItem}
      onLeaveItems={onLeaveItems}
      peekedId={peekedId}
    >
      {narrow ? null : children}
    </DockContextRail>
  );

  // Floating zones live inside the shell's layout: a `display: contents`
  // layer keeps their fixed boxes from creating a flex item of their own.
  // The cards get one confined stacking context (`ttyd-floating-cards`) so
  // their interaction raise (50, 51, …) orders them against each other only —
  // never above body-portaled dialogs, which sit at the same 50 outside it.
  const floatingLayer =
    floatingZones || floatingBar ? (
      <div className="ttyd-floating-layer" data-floating-layer="">
        {floatingZones ? (
          <div className="ttyd-floating-cards" data-floating-cards="">
            {floatingZones}
          </div>
        ) : null}
        {floatingBar}
      </div>
    ) : null;

  // --- Narrow viewport: the center is the only workspace column; the overlay
  // drawer hosts a zone's active surface or the sessions panel. Zones and the
  // wide row stay unmounted (their panes stay alive in `afterRow`). The rail
  // remains as the shell's bottom-edge strip; row-level drag chrome stays out
  // because this layout has no docked zone targets.
  if (narrow) {
    return (
      <div className={cn("ttyd-shell", className)}>
        <button
          type="button"
          className="ttyd-hamburger"
          aria-label={hamburgerLabel ?? strings.dock.toggleShellDrawer}
          onClick={onToggleDrawer}
        >
          <Icon name="layout-left" />
        </button>
        {overlay?.open && overlay.content ? (
          <>
            <div
              className="ttyd-backdrop"
              onClick={overlay.onBackdropClick}
              aria-hidden="true"
            />
            <div
              className={cn(
                "ttyd-sidebar-overlay oc-glass-floating",
                overlay.side && `ttyd-sidebar-overlay--${overlay.side}`,
              )}
            >
              {overlay.content}
            </div>
          </>
        ) : null}
        <div className="ttyd-narrow-center">{center}</div>
        {rightColumn ?? defaultRightColumn}
        {statusBar}
        {afterRow}
        {floatingLayer}
      </div>
    );
  }

  // --- Wide layout: sidebar, left zone, workspace column (center + bottom),
  // right column — the default context rail unless the caller overrides it.
  // The row band shares one flex line; the status strip is the shell's floor
  // beneath it, outside the zone system. ---
  return (
    <div
      className={cn("ttyd-shell", className)}
      data-cluster-reserve={clusterReserve}
    >
      <div className="ttyd-shell-main">
        {sidebar}
        {clusterChrome}
        <div className="ttyd-workspace-row" data-workspace-row>
          {leftZone}
          <div className="ttyd-workspace-column" data-workspace-dock>
            {center}
            {bottomZone}
            {bottomPeek}
          </div>
          {leftPeek}
          {rightColumn ?? defaultRightColumn}
        </div>
        {rowSiblings}
      </div>
      {statusBar}
      {afterRow}
      {floatingLayer}
    </div>
  );
}
