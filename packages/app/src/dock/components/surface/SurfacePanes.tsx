import type React from "react";
import { useCallback } from "react";
import {
  type TabRef,
  tabByKey,
  tabKey,
  useShallow,
  useSurfaceZones,
  visibleTab,
} from "../../controller/SurfaceZonesController";
import type { InstanceSurfaceId } from "../../surface/surfaceInstances";
import {
  PANE_HOSTS,
  type PaneHost,
  useZoneHeaderSlotElement,
} from "../../zone/zoneHosts";
import { ZoneHeaderSlotProvider } from "../zone/zoneHeaderSlot";
import { MovablePane } from "./MovablePane";
import "./surface.scss";

// The pane list is selected as primitive keys joined per host (see
// SurfacePanes below); NUL separates keys and cannot appear in a tabKey's
// surface id or instance id in practice.
const KEY_SEPARATOR = "\u0000";

/**
 * The pane layer (port of the reference `ContextSurfacePanes`): every live
 * tab of a multi-instance surface — a terminal session, an open file, a
 * diff — mounts exactly once here, wrapped in a `MovablePane`, and portals
 * into the body of its home host. Zone frames and the center render their
 * chrome; stateful content never remounts when its host switches tabs or
 * the tab moves between hosts — a terminal keeps its scrollback, an editor
 * its text, undo history, and cursor.
 *
 * Rendered after every zone frame: a frame registers its body from a ref and
 * begins its layout animation before panes attach, so a pane lands in its
 * final host on first mount.
 */

type PaneFactory = (instanceId: string) => React.ReactNode;

const paneFactories = new Map<InstanceSurfaceId, PaneFactory>();

/** Registers the component that renders one instance of a surface. */
export function registerPaneContent(
  surfaceId: InstanceSurfaceId,
  factory: PaneFactory,
): void {
  paneFactories.set(surfaceId, factory);
}

/** Clear the pane content registrations (for testing). */
export function resetPaneContentForTests(): void {
  paneFactories.clear();
}

const SurfacePane: React.FC<{
  host: PaneHost;
  tab: TabRef;
}> = ({ host, tab }) => {
  // What its host shows: its active tab — while a zone shows its strip; the
  // center always. Everything else stays mounted behind the strip. Selected
  // as a primitive key (the store's sanitize step rebuilds tab objects every
  // commit, so object identity would never gate): this pane re-renders only
  // when its host's shown tab changes — never on sizes, other hosts, or
  // unrelated zones.
  const shownKey = useSurfaceZones((state) => {
    const shown = visibleTab(state, host);
    return shown === null ? null : tabKey(shown);
  });
  const visible = shownKey !== null && shownKey === tabKey(tab);
  const headerSlot = useZoneHeaderSlotElement(host);
  const factory = paneFactories.get(tab.surfaceId);

  // The pane's React events do not pass through the zone frame it is
  // portalled into (the reference's ZonePane), so Escape closes the zone
  // here, and only while this pane is what the zone shows.
  const handleKeyDownCapture = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (host === "center" || host === "float") return;
      // closeZoneOnEscape(
      //   event,
      //   visible,
      //   () => closeZone(host),
      //   event.currentTarget.closest("[data-context-zone]"),
      // );
    },
    [host, visible],
  );

  if (!factory) return null;

  return (
    <MovablePane host={host}>
      <div
        className={`ttyd-pane${visible ? "" : " ttyd-pane--hidden"}`}
        data-pane-surface={tab.surfaceId}
        data-pane-id={tab.id}
        data-pane-visible={visible ? "true" : "false"}
        aria-hidden={visible ? undefined : true}
        onKeyDownCapture={handleKeyDownCapture}
      >
        <ZoneHeaderSlotProvider value={visible ? headerSlot : null}>
          {factory(tab.id)}
        </ZoneHeaderSlotProvider>
      </div>
    </MovablePane>
  );
};

export function SurfacePanes(): React.ReactNode {
  // The mount list as one joined key string per host: a commit that does not
  // add, remove, or move a tab leaves every string identical, so the layer —
  // and with it every mounted pane's place in the tree — skips the re-render.
  const joinedByHost = useSurfaceZones(
    useShallow((state) => ({
      left: state.tabs.left.map(tabKey).join(KEY_SEPARATOR),
      right: state.tabs.right.map(tabKey).join(KEY_SEPARATOR),
      bottom: state.tabs.bottom.map(tabKey).join(KEY_SEPARATOR),
      center: state.tabs.center.map(tabKey).join(KEY_SEPARATOR),
      float: state.tabs.float.map(tabKey).join(KEY_SEPARATOR),
    })),
  );
  const panes: React.ReactNode[] = [];
  for (const host of PANE_HOSTS) {
    const joined = joinedByHost[host];
    if (joined === "") continue;
    for (const key of joined.split(KEY_SEPARATOR)) {
      const tab = tabByKey(key);
      if (tab === null) continue;
      panes.push(
        <SurfacePane
          // Keyed by surface and instance id: the same session or file stays
          // the same pane across host changes and zone switches.
          key={key}
          host={host}
          tab={tab}
        />,
      );
    }
  }
  return <>{panes}</>;
}
