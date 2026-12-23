import { type DockTab, DockTabs, Icon } from "@ttyx/ui-kit";
import type React from "react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { glyphSelector } from "../../../components/common/ThemeIconImage";
import { decodeGitDiffTarget } from "../../../components/git/GitPanel";
import { useResolvedIconTheme } from "../../../theme";
import { useActiveSession } from "../../controller/ActiveSessionController";
import {
  activateInstance,
  closeInstance,
  homeInstance,
  reorderTabs,
  type TabRef,
  tabByKey,
  tabKey,
  useShallow,
  useSurfaceZones,
  visibleTab,
} from "../../controller/SurfaceZonesController";
import {
  startZoneDragGesture,
  type ZoneDragGesture,
} from "../../controller/ZoneDragController";
import { floatTab } from "../../controller/ZoneFloatController";
import {
  type InstanceSurfaceId,
  TERMINAL_SURFACE_ID,
} from "../../surface/surfaceInstances";
import { HOSTED_DROP_TARGETS } from "../../zone/zoneDropTargets";
import type { PaneHost } from "../../zone/zoneHosts";

const PATH_SPLIT = /[/\\]/;

/** Session cwds by terminal instance id (a terminal tab's id is its session id). */
type TerminalCwds = Readonly<Record<string, string | undefined>>;

/** A tab's path when it is a path-like surface; terminals path by session cwd. */
const tabPath = (
  tab: {
    surfaceId: InstanceSurfaceId;
    id: string;
  },
  cwd?: string,
): string | null => {
  if (tab.surfaceId === TERMINAL_SURFACE_ID) return cwd ?? null;
  if (tab.surfaceId === "diff") {
    try {
      return decodeGitDiffTarget(tab.id).path;
    } catch {
      return tab.id;
    }
  }
  return tab.id;
};

/**
 * The tab label: a basename, disambiguating with folder tails when other
 * tabs of the host share one (the reference's tab-label rule). Files and
 * diffs disambiguate against each other across their surfaces; terminals
 * label by their session cwd (falling back to the kind before a cwd is
 * reported) and join the same disambiguation.
 */
export function instanceLabel(
  surfaceId: InstanceSurfaceId,
  instanceId: string,
  siblings: readonly { surfaceId: InstanceSurfaceId; id: string }[],
  terminalCwds?: TerminalCwds,
): string {
  const path = tabPath(
    { surfaceId, id: instanceId },
    terminalCwds?.[instanceId],
  );
  if (path === null) {
    return surfaceId === TERMINAL_SURFACE_ID ? "terminal" : instanceId;
  }
  const segments = path.split(PATH_SPLIT).filter(Boolean);
  const base = segments.length > 0 ? segments[segments.length - 1] : instanceId;
  const sameBase = siblings
    .filter(
      (sibling) =>
        !(sibling.surfaceId === surfaceId && sibling.id === instanceId),
    )
    .map((sibling) => tabPath(sibling, terminalCwds?.[sibling.id]))
    .filter((siblingPath): siblingPath is string => siblingPath !== null)
    .filter(
      (siblingPath) =>
        siblingPath.split(PATH_SPLIT).filter(Boolean).at(-1) === base,
    );
  if (sameBase.length === 0) return base;
  // Grow the tail leftward until the label is unique among the siblings.
  for (let take = 2; take <= segments.length; take += 1) {
    const candidate = segments.slice(-take).join("/");
    if (
      !sameBase.some(
        (siblingPath) =>
          siblingPath
            .split(PATH_SPLIT)
            .filter(Boolean)
            .slice(-take)
            .join("/") === candidate,
      )
    ) {
      return candidate;
    }
  }
  return path;
}

/**
 * Adapter — a host's tab strip bound to the app's stores (design D1): the
 * kit `DockTabs` owns the strip DOM, the sortable drag chrome, the
 * host-move menu, and the drag-out seam; this adapter resolves the host's
 * tabs into the kit's descriptors (disambiguated labels + themed glyphs) and
 * routes activate/close/reorder/move intents and the zone-drag handoff back
 * into the surface-zones store and the zone-drag controller.
 */
export function HostTabsRow({ host }: { host: PaneHost }): React.ReactNode {
  // Selector subscriptions (perf): the store's sanitize step rebuilds every
  // tab object and array on each commit, so `state.tabs[host]` identity is
  // never stable — selecting it directly would still re-render on every
  // commit. The row selects primitive keys instead: it re-renders only when
  // this host's key list or its shown key really changes, not on sizes,
  // other hosts, or activation stamps.
  const tabKeys = useSurfaceZones(
    useShallow((state) => state.tabs[host].map(tabKey)),
  );
  // The host's *shown* tab marks the row's selected tab: while a panel
  // replaces the pane, none is selected and clicking one returns to it.
  // `visibleTab` reads the whole layout state (tabs, activeTab and zones),
  // so it projects to a primitive key rather than the (unstable) tab object.
  const activeKey = useSurfaceZones((state) => {
    const shown = visibleTab(state, host);
    return shown === null ? null : tabKey(shown);
  });
  const tabs = useMemo(() => {
    const refs: TabRef[] = [];
    for (const key of tabKeys) {
      const ref = tabByKey(key);
      if (ref !== null) refs.push(ref);
    }
    return refs;
  }, [tabKeys]);

  const resolvedIconTheme = useResolvedIconTheme();

  // The session cwds of this host's terminals, selected per tab id so a cwd
  // frame for another session (or another host's terminal) never re-renders
  // this row.
  const terminalCwds = useActiveSession(
    useShallow((state) => {
      const cwds: Record<string, string | undefined> = {};
      for (const tab of tabs) {
        if (tab.surfaceId === TERMINAL_SURFACE_ID) {
          cwds[tab.id] = state.cwdBySession.get(tab.id);
        }
      }
      return cwds;
    }),
  );

  // The descriptors the kit renders: disambiguated labels plus the themed
  // file glyph resolved here (terminals carry the tty mark instead). The kit
  // only composes the chrome; it never decodes what a tab "is".
  const terminalIcon = (
    <Icon name="tty" className="size-3.5 shrink-0 text-foreground/70" />
  );
  const fallbackFileIcon = (
    <Icon name="file-2" className="size-3.5 shrink-0 text-foreground/70" />
  );
  const descriptors: DockTab[] = tabs.map((tab) => {
    const path = tabPath(tab, terminalCwds[tab.id]);
    const icon =
      tab.surfaceId === TERMINAL_SURFACE_ID
        ? terminalIcon
        : path === null
          ? null
          : (glyphSelector(resolvedIconTheme, path) ?? fallbackFileIcon);
    return {
      key: tabKey(tab),
      label: instanceLabel(tab.surfaceId, tab.id, tabs, terminalCwds),
      icon,
    };
  });

  // The drag-out gesture: the kit calls back at drag start with the row's
  // bounds; this adapter hands the drag to the shared zone-drag controller,
  // whose overlay offers every host plus the float card.
  const zoneGestureRef = useRef<ZoneDragGesture | null>(null);
  useEffect(() => () => zoneGestureRef.current?.cancel(), []);

  const handleZoneDragStart = useCallback(
    (
      { key, label }: { key: string; label: string },
      bounds: { left: number; top: number; right: number; bottom: number },
    ) => {
      const tab = tabByKey(key);
      if (!tab) return;
      zoneGestureRef.current?.cancel();
      zoneGestureRef.current = startZoneDragGesture(
        {
          surfaceId: key,
          label,
          from: host,
          hosts: HOSTED_DROP_TARGETS,
          onDrop: (target) => {
            if (target === "float") {
              floatTab(tab.surfaceId, tab.id);
              return;
            }
            // A tab drag only ever offers hosts; the rail is not one.
            if (target === "left-rail") return;
            homeInstance(tab.surfaceId, tab.id, target);
          },
        },
        (point) =>
          point.y < bounds.top - 16 ||
          point.y > bounds.bottom + 16 ||
          point.x < bounds.left - 16 ||
          point.x > bounds.right + 16,
      );
    },
    [host],
  );

  const endZoneDrag = useCallback(() => {
    const gesture = zoneGestureRef.current;
    zoneGestureRef.current = null;
    return gesture?.finish() ?? false;
  }, []);

  const cancelZoneDrag = useCallback(() => {
    zoneGestureRef.current?.cancel();
    zoneGestureRef.current = null;
  }, []);

  const handleActivate = useCallback((key: string) => {
    const tab = tabByKey(key);
    if (tab) activateInstance(tab.surfaceId, tab.id);
  }, []);

  const handleClose = useCallback((key: string) => {
    const tab = tabByKey(key);
    if (tab) closeInstance(tab.surfaceId, tab.id);
  }, []);

  const handleReorder = useCallback(
    (activeKey: string, overKey: string) => {
      reorderTabs(host, activeKey, overKey);
    },
    [host],
  );

  const handleMoveToHost = useCallback((key: string, target: PaneHost) => {
    const tab = tabByKey(key);
    if (tab) homeInstance(tab.surfaceId, tab.id, target);
  }, []);

  return (
    <DockTabs
      host={host}
      tabs={descriptors}
      activeKey={activeKey}
      onActivate={handleActivate}
      onClose={handleClose}
      onReorder={handleReorder}
      onMoveToHost={(key, target) => handleMoveToHost(key, target as PaneHost)}
      onZoneDragStart={handleZoneDragStart}
      onZoneDragEnd={endZoneDrag}
      onZoneDragCancel={cancelZoneDrag}
    />
  );
}
