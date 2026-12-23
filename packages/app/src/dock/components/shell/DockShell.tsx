import { DockShell as DockShellSurface } from "@ttyx/ui-kit";
import { CommandPalette } from "../../../components/palette/CommandPalette";
import { WelcomePage } from "../../../components/welcome/WelcomePage";
import { ContextPanelRail } from "../../adapters/ContextRail";
import { FloatingPanelCards } from "../../adapters/FloatingPanelCards";
import { FloatingZonesProvider } from "../../adapters/FloatingZones";
import { FloatZone } from "../../adapters/FloatZone";
import {
  MinimizedPanelsBar,
  MinimizedPanelsProvider,
} from "../../adapters/MinimizedPanels";
import { RailPeekPanel } from "../../adapters/RailPeek";
import { StatusBar } from "../../adapters/StatusBar";
import { ZoneDropOverlay } from "../../adapters/ZoneDropOverlay";
import { ZoneFitArbiter } from "../../adapters/ZoneFitArbiter";
import { ContextPanel } from "../../adapters/ZoneFrame";
import { useShellLayoutController } from "../../controller/ShellLayoutController";
import { HostTabsRow } from "../surface/HostTabsRow";
import { SurfacePanes } from "../surface/SurfacePanes";
import { ControlCluster, ControlClusterActions } from "./ControlCluster";
import { LeftRailSwitcher } from "./LeftRailSwitcher";
import { SessionSidebar } from "./SessionSidebar";

// No props: the sidebar and the dock are self-contained.
type Props = Record<string, never>;

/**
 * Adapter — the dock shell bound to the app's stores (design D1): the kit is
 * the View (`@ttyx/ui-kit` `DockShell` composes the row, owns the layout DOM
 * and the narrow-drawer chrome); this adapter renders every region as an
 * element fed by `useShellLayoutController` — sessions sidebar, zones,
 * center host, rail, peeks, drop overlay, arbiter — and routes the hamburger
 * and backdrop gestures back to the controller. Nothing here fetches,
 * persists, or duplicates model state; the two ephemeral presentation
 * providers only coordinate chrome (which surface is popped out, and the
 * pills one bottom bar lists). The drop overlay it mounts offers the docked
 * hosts and the float card: a tab dropped there homes in the floating zone
 * (`FloatZone`), while a panel floats its own zone card.
 */
export function DockShell(_props: Props) {
  const shell = useShellLayoutController();

  // The session sidebar's content: the left-rail panel the profile selected.
  const SidebarContent = shell.leftPanelDef?.content;

  // The narrow-drawer content: the overlay re-resolves its host against live
  // state at render, so a surface switch or a rail toggle while it is open
  // follows through.
  const OverlayContent = shell.overlayContentDef?.content;

  const shellSurface = (
    <DockShellSurface
      narrow={shell.isNarrow}
      clusterReserve={shell.clusterReserve}
      sidebar={
        <SessionSidebar
          open={shell.sidebarOpen}
          width={shell.sidebarWidth}
          onWidthChange={shell.handleSidebarWidthChange}
          peek={shell.peek}
        >
          <div className="flex h-full min-h-0 flex-col">
            <LeftRailSwitcher
              panels={shell.leftPanels}
              activeId={shell.leftPanelDef?.id}
              onSelect={shell.setLeftPanel}
            />
            <div className="flex min-h-0 flex-1 flex-col">
              {SidebarContent ? <SidebarContent /> : null}
            </div>
          </div>
        </SessionSidebar>
      }
      // The persistent cluster overlays the sidebar's reserved top strip;
      // rendered outside the column so a toggle never re-mounts it (design
      // D2).
      clusterChrome={
        <ControlCluster
          sidebarOpen={shell.sidebarOpen}
          onToggleSidebar={shell.toggleSidebar}
          peekTriggerHandlers={shell.peek.triggerHandlers}
        />
      }
      centerHeader={<HostTabsRow host="center" />}
      centerHostRef={shell.registerCenterHost}
      centerWelcome={shell.centerHasTab ? null : <WelcomePage />}
      bottomZone={<ContextPanel zone="bottom" />}
      bottomPeek={<RailPeekPanel zone="bottom" peek={shell.railPeek} />}
      // The hover-preview cards float over the work area from inside the row
      // (side zones) and the dock column (the band), the same two positioning
      // contexts an expanded zone overlays — but outside the zone frames, so
      // nothing here resizes the work area. The right zone's card rides with
      // its rail column below.
      // The context rail is the shell's right column: the right zone and its
      // preview card sit in it beside the icon strip, so the panel and the
      // strip join as one surface instead of two floating cards. On a narrow
      // viewport the rail hides entirely: its surfaces join the bottom pill
      // bar, the foot controls keep an end-top corner seat, and the zone and
      // its peek card leave (zones do not render narrow).
      rightColumn={
        <ContextPanelRail
          narrow={shell.isNarrow}
          panels={shell.visibleRight}
          onTogglePanel={shell.handleToggleSurface}
          registry={shell.configurableRightPanels}
          savedOrder={shell.railOrder}
          onReorder={shell.setRailOrder}
          footer={
            <ControlClusterActions
              railHoverPreview={{
                enabled: shell.railPeekEnabled,
                onChange: shell.setRailPeekEnabled,
              }}
              floatZone={{
                visible: shell.floatZoneVisible,
                onChange: shell.setFloatZoneVisible,
              }}
            />
          }
          showOrderNumbers={shell.revealOrderNumbers}
          onHoverPanel={shell.railPeek.onHoverPanel}
          onLeavePanel={shell.railPeek.onLeavePanel}
          peekedSurfaceId={
            shell.railPeek.peek !== null && shell.railPeek.peek.phase === "in"
              ? shell.railPeek.peek.surfaceId
              : null
          }
        >
          {shell.isNarrow ? null : (
            <>
              <ContextPanel zone="right" />
              <RailPeekPanel zone="right" peek={shell.railPeek} />
            </>
          )}
        </ContextPanelRail>
      }
      onToggleDrawer={shell.handleHamburger}
      overlay={
        shell.overlayOpen && OverlayContent
          ? {
              open: true,
              side: shell.overlayHost?.kind === "zone" ? "right" : "left",
              content: <OverlayContent />,
              onBackdropClick: shell.closeOverlay,
            }
          : null
      }
      rowSiblings={
        <>
          <ZoneDropOverlay />
          <ZoneFitArbiter
            sessionsOpen={shell.sidebarOpen}
            sessionsWidth={shell.sidebarWidth}
            onFoldSessions={shell.foldSessionsBar}
            onUnfoldSessions={shell.unfoldSessionsBar}
          />
        </>
      }
      // The floating layer hosts any number of cards: the `float` host's card
      // plus every zone's popped-out panel card. Panel pop-outs live here, out
      // of the rail/zone subtree, so a rail click or a zone closing never takes
      // the card away. The frame itself lifts whichever card the user presses
      // or focuses above the others.
      floatingZones={
        <>
          <FloatZone
            visible={shell.floatZoneVisible}
            onVisibleChange={shell.setFloatZoneVisible}
          />
          <FloatingPanelCards />
        </>
      }
      // One bottom bar for every minimized zone: the frames register their
      // pills with the provider around the shell (a docked pill names its
      // zone; a floating card keeps its surface label).
      floatingBar={<MinimizedPanelsBar />}
      // The shell's floor chrome, beneath the row (and beneath the narrow
      // rail): outside the zone system, so no zone placement or fit changes.
      statusBar={<StatusBar />}
      // Rendered after the zone frames: they register their bodies from refs
      // and begin their layout animations before panes attach (design D1).
      // The command palette mounts in both layouts (add-workspace-content-
      // search, task 5.2) so the chord overlay works narrow and wide.
      afterRow={
        <>
          {/* Zones do not render when narrow: panes stay mounted detached,
              their live state intact until a host returns. */}
          <SurfacePanes />
          <CommandPalette />
        </>
      }
    />
  );

  return (
    <FloatingZonesProvider>
      <MinimizedPanelsProvider>{shellSurface}</MinimizedPanelsProvider>
    </FloatingZonesProvider>
  );
}
