import { useDockShellKeyboard, useDockSidebarPeek } from "@ttyx/ui-kit";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useStore } from "zustand";
import { onGlobalChord } from "../../hotkeys/globalChords";
import { getEffectiveChords, isRecording } from "../../hotkeys/store";
import type { HotkeyActionId } from "../../hotkeys/types";
import { OUTPUT_PANEL_ID } from "../adapters/OutputPanel";
import { LAYOUT_ANIMATION_MS } from "../layoutAnimation";
import { type OverlayHost, ShellLayoutModel } from "../models/ShellLayoutModel";
import { onSidebarPanelRequest } from "../sidebarActions";
import {
  loadActivePanels,
  resolveLeftPanel,
  saveActivePanels,
} from "../sidebarPersistence";
import {
  getLeftRailMembers,
  subscribeLeftRailMembers,
} from "../surface/leftRailMembership";
import {
  getLeftRailPanels,
  getPanelById,
  getSurfacePanels,
  isSurfacePanel,
  visibleRightPanels,
} from "../surface/SidebarRegistry";
import {
  type InstanceSurfaceId,
  isInstanceSurface,
} from "../surface/surfaceInstances";
import { useSidebarPanelsVersion } from "../surface/useSidebarPanels";
import { getZoneBody, paneHostOfElement, setZoneBody } from "../zone/zoneHosts";
import { useRailPeekController } from "./RailPeekController";
import {
  activateInstance,
  activateSurface,
  activeSurfaceOfZone,
  centerActiveInstance,
  getSurfaceZonesState,
  hasZonedTab,
  hostTabs,
  isZoneExpanded,
  litSurfaces,
  type PaneHost,
  type SurfaceZone,
  subscribeSurfaceZones,
  toggleSurface,
  toggleZone,
  useShallow,
  useSurfaceZones,
  zoneOfSurface,
} from "./SurfaceZonesController";

export type { OverlayHost };

/**
 * Controller — the shell chrome layout (session sidebar, rail composition,
 * narrow-viewport overlay, keyboard chords, hover previews). The only module
 * importing both the ShellLayoutModel and React. It resolves ownership,
 * subscribes the model's store, wires the DOM and external event seams to
 * the model's actions (viewport changes, panel requests, the keyboard
 * chords), and composes the layout with the shared zone state
 * (SurfaceZonesController) and the panel registry into the single result
 * the DockShell view renders from. Everything stateful that is not React —
 * the persisted profile and its write-back, the chord's hold-to-reveal
 * timing, the last-touched host, the overlay host policy — lives in the
 * model; the hover previews' state machines live in their own models,
 * composed here through their controllers.
 *
 * Ownership: per-mount — the DockShell mounts once and hands everything down
 * as props, and per-mount keeps test renders isolated (each mount re-reads
 * the persisted profile, exactly like the previous useState initializers).
 * A shared singleton would only be needed if a second consumer mounted a
 * shell chrome.
 */
function useShellLayoutResult() {
  const [model] = useState(
    () =>
      new ShellLayoutModel({
        // The persistence module is the data source, wired in here at the
        // composition root — the model never touches localStorage.
        load: loadActivePanels,
        save: saveActivePanels,
        narrow: window.innerWidth < 600,
      }),
  );
  // zustand's React binding: subscribes the model's vanilla store and
  // returns the whole snapshot — the view reads most of it every render.
  const snapshot = useStore(model.store);

  // --- Session sidebar (left column): open at its width, or collapsed ---
  // The registry is static per boot, but which panels it yields for each rail
  // depends on the left-rail membership and on panels registering and leaving
  // at runtime (the extension views) — subscribing both here re-renders the
  // shell when a panel is parked, returned, added or dropped.
  const leftMembers = useSyncExternalStore(
    subscribeLeftRailMembers,
    getLeftRailMembers,
  );
  const panelsVersion = useSidebarPanelsVersion();
  const leftPanels = useMemo(
    () => getLeftRailPanels(),
    [leftMembers, panelsVersion],
  );
  const rightPanels = useMemo(
    () => getSurfacePanels(),
    [leftMembers, panelsVersion],
  );

  const setSidebarOpen = useCallback(
    (open: boolean) => {
      model.setSidebarOpen(open);
    },
    [model],
  );
  const toggleSidebar = useCallback(() => {
    model.touchHost({ kind: "left" });
    model.toggleSidebar();
  }, [model]);

  // --- Zone state: the surface layout around the dock (SurfaceZonesModel) ---
  // Selector subscription (perf): the shell selects only the layout facts
  // its derivations read — which zones are open or expanded, what each one
  // shows, whether the center has a tab, and which instance surfaces have
  // zoned tabs (joined ids for the content-driven rail entries) — all
  // primitives. Size commits, tab reorders, and activation stamps then
  // never re-render the whole shell. Event handlers keep reading the live
  // state through getSurfaceZonesState(), and the rail-peek dismissal
  // subscribes to every commit imperatively below.
  const instanceSurfaceIds = useMemo(
    () =>
      rightPanels
        .filter((panel) => isInstanceSurface(panel.id))
        .map((panel) => panel.id as InstanceSurfaceId),
    [rightPanels],
  );
  const zones = useSurfaceZones(
    useShallow((state) => ({
      rightExpanded: isZoneExpanded(state, "right"),
      bottomExpanded: isZoneExpanded(state, "bottom"),
      activeRight: activeSurfaceOfZone(state, "right"),
      activeBottom: activeSurfaceOfZone(state, "bottom"),
      centerHasTab: centerActiveInstance(state) !== null,
      zonedInstances: instanceSurfaceIds
        .filter((id) => hasZonedTab(state, id))
        .join(","),
    })),
  );
  // The projection's active-surface field for one zone.
  const activeOfZone = (zone: SurfaceZone): string | null =>
    zone === "right" ? zones.activeRight : zones.activeBottom;

  // --- Right rail composition: user order + hidden set (same storage key) ---
  // One visibility/order filter shared by the rail render and the digit
  // shortcuts. Panels registered `hiddenFromRail` (the extension surfaces,
  // homed in the bottom zone) never join the rail or its configure dialog.
  // Content-driven rail visibility (context-panel-rail): the
  // editor, diff, and terminal entries join the rail's visible order — and
  // therefore the digit mapping — only while one of the surface's tabs is
  // homed in a zone, and leave when the last one moves or closes. A surface
  // living only in the center is the center's own strip's to represent.
  // Content-driven entries trail the user-composed panels; the saved order
  // and the configure dialog stay user-panels-only.
  const railPanels = useMemo(
    () => rightPanels.filter((panel) => !panel.hiddenFromRail),
    [rightPanels],
  );
  const visibleRight = useMemo(() => {
    const userPanels = visibleRightPanels(
      railPanels.filter((panel) => !isInstanceSurface(panel.id)),
      {
        rightOrder: snapshot.railOrder,
        rightHidden: snapshot.railHidden,
      },
    );
    const zoned = new Set(
      zones.zonedInstances === "" ? [] : zones.zonedInstances.split(","),
    );
    const contentPanels = railPanels.filter(
      (panel) => isInstanceSurface(panel.id) && zoned.has(panel.id),
    );
    return [...userPanels, ...contentPanels];
  }, [
    railPanels,
    snapshot.railOrder,
    snapshot.railHidden,
    zones.zonedInstances,
  ]);
  // The configure dialog lists user-hideable panels; content-driven
  // surfaces are not user-composition, so they stay out of it.
  const configurableRightPanels = useMemo(
    () => railPanels.filter((panel) => !isInstanceSurface(panel.id)),
    [railPanels],
  );

  // The collapsed sidebar slides out over the work area while a mouse rests
  // on the start edge (design D3). Wide layout only: the narrow overlay is
  // the small-screen affordance, and a peek would fight it.
  const peek = useDockSidebarPeek({
    enabled: !snapshot.isNarrow && !snapshot.sidebarOpen,
    layoutAnimationMs: LAYOUT_ANIMATION_MS,
  });

  // Which hovered surfaces may preview: a registered single-instance panel
  // that is not already on screen. A multi-instance surface's content is a
  // keep-alive pane portalled by host, so hovering its icon must not move it,
  // remount it, or fight the tab strip of the zone showing it; and a surface
  // already lit in an open zone is on screen — there is nothing to preview.
  const canPeekSurface = useCallback((surfaceId: string) => {
    const panel = getPanelById(surfaceId);
    if (!panel || !isSurfacePanel(panel) || isInstanceSurface(surfaceId)) {
      return false;
    }
    return !litSurfaces(getSurfaceZonesState()).has(surfaceId);
  }, []);

  // A mouse resting on a rail icon floats that panel over the work area. Wide
  // layout only, and only while the setting holds: the narrow overlay is the
  // small-screen affordance, and a preview would fight it (same rule as the
  // sidebar's peek).
  const railPeek = useRailPeekController({
    enabled: !snapshot.isNarrow && snapshot.railPeekEnabled,
    canPeek: canPeekSurface,
  });

  // A preview is a look, not a choice. Whatever really changes the zone
  // layout — the icon's own click, a digit chord, a drop, a panel request —
  // puts the card away, so it never stays up describing a state that is gone.
  // Subscribed imperatively: the shell no longer renders every zone commit,
  // but every commit must still dismiss the preview.
  useEffect(() => {
    return subscribeSurfaceZones(() => {
      railPeek.dismiss();
    });
  }, [railPeek.dismiss]);

  // --- Viewport width for responsive ---
  useEffect(() => {
    const mql = window.matchMedia("(max-width: 599px)");
    const handler = (e: MediaQueryListEvent) => {
      // Going wide also dismisses the narrow overlay (one model commit).
      model.setNarrow(e.matches);
    };
    mql.addEventListener("change", handler);
    return () => mql.removeEventListener("change", handler);
  }, [model]);

  // External "make this panel active" requests (e.g. the Info panel's
  // change-counts row surfacing the Git panel). A left request reveals the
  // session sidebar (the sessions panel is its content); every other request
  // activates the surface in its current zone, opening the zone if it is
  // closed.
  useEffect(() => {
    return onSidebarPanelRequest(({ side, panelId }) => {
      if (side === "left") {
        model.setLeftPanel(panelId);
        model.touchHost({ kind: "left" });
        model.setSidebarOpen(true);
        return;
      }
      const zone = zoneOfSurface(getSurfaceZonesState(), panelId);
      model.touchHost({ kind: "zone", zone });
      activateSurface(panelId);
    });
  }, [model]);

  // The fit arbiter's handles on the session sidebar (zoneFit): folding
  // collapses it; restore reopens at the remembered width.
  const foldSessionsBar = useCallback(() => {
    setSidebarOpen(false);
  }, [setSidebarOpen]);
  const unfoldSessionsBar = useCallback(() => {
    setSidebarOpen(true);
  }, [setSidebarOpen]);

  // A rail icon click (a bottom-bar pill in narrow): the surface's zone is
  // open on it → the zone closes; otherwise the surface activates in its
  // zone. Narrow resolves the same toggle onto the overlay drawer: the pill
  // opens the drawer on the surface, and tapping the shown surface's pill
  // again puts the drawer away.
  const handleToggleSurface = useCallback(
    (id: string) => {
      const state = getSurfaceZonesState();
      const zone = zoneOfSurface(state, id);
      model.touchHost({ kind: "zone", zone });
      const shell = model.store.getState();
      if (shell.isNarrow) {
        if (
          shell.overlayOpen &&
          shell.overlayHost?.kind === "zone" &&
          shell.overlayHost.zone === zone &&
          activeSurfaceOfZone(state, zone) === id
        ) {
          model.closeOverlay();
          return;
        }
        activateSurface(id);
        model.openOverlay({ kind: "zone", zone });
        return;
      }
      toggleSurface(id);
    },
    [model],
  );

  // The extension surfaces have no rail icons (their zone is the bottom
  // one): the Mod+Shift+U chord is the icon's click, through the same toggle
  // so the narrow overlay and the host bookkeeping behave identically.
  useEffect(
    () =>
      onGlobalChord("output.toggle", () =>
        handleToggleSurface(OUTPUT_PANEL_ID),
      ),
    [handleToggleSurface],
  );

  // --- The focused pane host: the zone, center, or floating card the user
  // --- last pointed at or focused. The digit chords read it at press time
  // --- (Mod+N = the Nth tab of the focused host), so it stays event-time
  // --- state rather than a rendered fact. A press outside every host (the
  // --- rail, the sidebar, a dialog) clears it and leaves the chords to the
  // --- rail's visible-surface order.
  const focusedHostRef = useRef<PaneHost | null>(null);
  // The element each pane last had focus on, keyed by the pane's wrapper
  // element (stable for the tab's whole life). Switching tabs hides the
  // outgoing pane with `display: none`, which drops focus to the body; the
  // digit chords hand it back to the incoming pane's remembered element.
  const paneFocusRef = useRef(new WeakMap<HTMLElement, HTMLElement>());
  useEffect(() => {
    const track = (event: Event): void => {
      focusedHostRef.current = paneHostOfElement(event.target);
      if (event.type !== "focusin" || !(event.target instanceof HTMLElement)) {
        return;
      }
      const pane = event.target.closest<HTMLElement>("[data-pane-id]");
      if (pane !== null) paneFocusRef.current.set(pane, event.target);
    };
    window.addEventListener("pointerdown", track, true);
    window.addEventListener("focusin", track, true);
    return () => {
      window.removeEventListener("pointerdown", track, true);
      window.removeEventListener("focusin", track, true);
    };
  }, []);

  // Focus the shown pane's remembered element. Deferred a frame because the
  // pane stays `display: none` until React commits the activation; focusing a
  // hidden element is a no-op.
  const focusShownPane = useCallback((host: PaneHost): void => {
    window.requestAnimationFrame(() => {
      const pane = getZoneBody(host)?.querySelector<HTMLElement>(
        '[data-pane-visible="true"]',
      );
      const element = pane ? paneFocusRef.current.get(pane) : undefined;
      if (element?.isConnected) element.focus({ preventScroll: true });
    });
  }, []);

  // --- The shell's own bindings come from the shared catalog: Mod+B toggles
  // --- the session sidebar, Mod+J the right zone, Mod+0..9 the Nth visible
  // --- surface in its zone — or, while a host with tabs is focused, the Nth
  // --- tab of that host. The kit owns the capture-phase listener, the
  // --- chord matching, and the hold-to-reveal timing (useDockShellKeyboard);
  // --- this controller resolves the effective chords from the app's
  // --- rebindable store and routes the intents back into the models.
  const { revealOrderNumbers } = useDockShellKeyboard(
    () => {
      const chords = getEffectiveChords();
      return {
        toggleSidebar: chords["sidebar.toggle"],
        toggleRightZone: chords["zone.right.toggle"],
        activateSurface: Array.from(
          { length: 10 },
          (_, index) =>
            chords[`surface.activate.${index + 1}` as HotkeyActionId],
        ),
      };
    },
    {
      onToggleSidebar: toggleSidebar,
      onToggleRightZone: () => {
        model.touchHost({ kind: "zone", zone: "right" });
        toggleZone("right");
      },
      onActivateSurface: (position) => {
        const state = getSurfaceZonesState();
        const host = focusedHostRef.current;
        if (host !== null) {
          const tabs = hostTabs(state, host);
          if (tabs.length > 0) {
            const tab = tabs[position - 1];
            if (tab !== undefined) {
              if (host !== "center" && host !== "float") {
                model.touchHost({ kind: "zone", zone: host });
              }
              activateInstance(tab.surfaceId, tab.id);
              focusShownPane(host);
            }
            // A focused host with tabs owns the digits: an out-of-range
            // position does nothing rather than reaching the rail.
            return;
          }
        }
        const panel = visibleRight[position - 1];
        if (panel) {
          const zone = zoneOfSurface(state, panel.id);
          model.touchHost({ kind: "zone", zone });
          activateSurface(panel.id);
          focusShownPane(zone);
        }
      },
    },
    // The app's chord recorder pauses the shell chords while a rebind is being
    // captured; matching gates through this live predicate.
    { enabled: () => !isRecording() },
  );

  // The center host: the active terminal's pane portals in here (and editors
  // and diffs would, if the center ever hosts them).
  const registerCenterHost = useCallback(
    (element: HTMLDivElement | null) => setZoneBody("center", element),
    [],
  );

  // The session sidebar's content: the left-rail panel the profile selected,
  // falling back to the first registered one when the id is stale or absent.
  const leftPanelDef = useMemo(
    () => resolveLeftPanel(leftPanels, snapshot.leftPanel),
    [leftPanels, snapshot.leftPanel],
  );

  // The overlay re-resolves its host against live state at render, so a
  // surface switch or a rail toggle while it is open follows through.
  const overlayContentDef = (() => {
    if (!snapshot.overlayOpen || snapshot.overlayHost === null) {
      return undefined;
    }
    if (snapshot.overlayHost.kind === "left") return leftPanelDef;
    const active = activeOfZone(snapshot.overlayHost.zone);
    return active === null ? undefined : getPanelById(active);
  })();

  // The narrow-viewport hamburger: closed → resolve and open the overlay;
  // open → put it away. With everything closed it opens the session sidebar,
  // falling back to the right zone when no sessions panel is registered.
  const handleHamburger = useCallback(() => {
    if (model.store.getState().overlayOpen) {
      model.closeOverlay();
      return;
    }
    // The zones live in the zone model: the liveness read crosses over at
    // the controller, and the model resolves the host policy from it.
    const zoneActive = (zone: SurfaceZone): string | null =>
      activeSurfaceOfZone(getSurfaceZonesState(), zone);
    let host = model.resolveOverlayHost(model.lastTouchedHost(), zoneActive);
    if (host === null) {
      if (leftPanelDef) {
        model.setSidebarOpen(true);
        host = { kind: "left" };
      } else {
        toggleZone("right");
        host = { kind: "zone", zone: "right" };
      }
    }
    model.openOverlay(host);
  }, [model, leftPanelDef]);

  const closeOverlay = useCallback(() => {
    model.closeOverlay();
  }, [model]);

  // The cluster is pinned to the shell's start-top corner (design D2). While
  // the sidebar is open the corner is the sidebar's own reserved strip; once
  // it closes, the row that reaches that corner — the terminal strip or a
  // zone expanded over the whole row — reserves the cluster's footprint
  // instead, so the buttons never sit over interactive content. `strip` and
  // `overlay` are the two sides of that rule; see the kit's dock sheet.
  // `overlay` covers a right or bottom zone only while it is expanded,
  // because docked it starts further along the row.
  const clusterReserve = snapshot.sidebarOpen
    ? null
    : zones.rightExpanded || zones.bottomExpanded
      ? "overlay"
      : "strip";

  // Whether the workspace center shows a tab (the view renders the welcome
  // overlay while it does not).
  const centerHasTab = zones.centerHasTab;

  // Bound actions handed to the view (stable identities, memoized on the model).
  const handleSidebarWidthChange = useCallback(
    (width: number) => {
      model.setSidebarWidth(width);
    },
    [model],
  );
  const setRailOrder = useCallback(
    (order: string[]) => {
      model.setRailOrder(order);
    },
    [model],
  );
  const setRailPeekEnabled = useCallback(
    (enabled: boolean) => {
      model.setRailPeekEnabled(enabled);
    },
    [model],
  );
  const setFloatZoneVisible = useCallback(
    (visible: boolean) => {
      model.setFloatZoneVisible(visible);
    },
    [model],
  );

  // One result object the view renders from. Deliberately not outer-memoized:
  // the DockShell destructures it into props of non-memoized children (the
  // same render behavior as before the split), and the individual actions
  // above keep their stable identities.
  const setLeftPanel = useCallback(
    (id: string) => {
      model.setLeftPanel(id);
    },
    [model],
  );

  return {
    ...snapshot,
    visibleRight,
    configurableRightPanels,
    leftPanels,
    leftPanelDef,
    overlayContentDef,
    clusterReserve,
    centerHasTab,
    peek,
    railPeek,
    revealOrderNumbers,
    // actions
    setSidebarOpen,
    toggleSidebar,
    setLeftPanel,
    foldSessionsBar,
    unfoldSessionsBar,
    handleToggleSurface,
    setRailOrder,
    setRailPeekEnabled,
    setFloatZoneVisible,
    handleSidebarWidthChange,
    handleHamburger,
    closeOverlay,
    registerCenterHost,
  };
}

/** The composed shell-chrome result the DockShell view renders from. */
export type ShellLayoutResult = ReturnType<typeof useShellLayoutResult>;

/**
 * The shell's controller hook. Without a selector: the full composed result.
 * With `select`: a render-time projection of that result. Note this is a
 * shape convenience, not a subscription filter — the shell layout model is
 * per-mount and the result composes several stores, so the hook re-runs
 * whenever any composed input changes, regardless of the projection.
 * (The store-backed hooks — useSurfaceZones, useActiveSession, useZoneDrag —
 * take real zustand selectors that gate re-renders.)
 */
export function useShellLayoutController(): ShellLayoutResult;
export function useShellLayoutController<TSelected>(
  select: (result: ShellLayoutResult) => TSelected,
): TSelected;
export function useShellLayoutController<TSelected>(
  select?: (result: ShellLayoutResult) => TSelected,
): ShellLayoutResult | TSelected {
  const result = useShellLayoutResult();
  return select ? select(result) : result;
}
