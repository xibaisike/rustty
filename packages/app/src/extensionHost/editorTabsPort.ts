/**
 * The extension host's editor-tab port over ttyx's dock tabs (change
 * add-browser-extension-host, task 6.6). ttyx groups its tabs by pane host, so
 * a group is one host and a tab is one instance of a multi-instance surface: an
 * editor, diff or notebook tab shows a document, a terminal tab shows a session.
 */

import type {
  EditorTabGroupState,
  EditorTabState,
  EditorTabsPort,
  UriComponents,
} from "@ttyx/extension-host";
import {
  activeTabOf,
  closeInstance,
  getSurfaceZonesState,
  type HostTab,
  hostOfTab,
  hostTabs,
  subscribeSurfaceZones,
  tabByKey,
  tabKey,
} from "../dock/controller/SurfaceZonesController";
import { PANE_HOSTS, type PaneHost } from "../dock/zone/zoneHosts";
import type { EditorRegistry } from "./editorRegistry";
import { documentUri } from "./workspaceUri";

export interface EditorTabsPortOptions {
  readonly registry: EditorRegistry;
  /** The workspace folder URI the extension host was initialized with. */
  readonly root: UriComponents;
}

/** The protocol's zero-based position of each host (a host keeps its column). */
const VIEW_COLUMNS: Readonly<Record<PaneHost, number>> = {
  center: 0,
  right: 2,
  bottom: 3,
  float: 4,
};

const isPaneHost = (value: string): value is PaneHost =>
  (PANE_HOSTS as readonly string[]).includes(value);

const basename = (path: string): string =>
  path.slice(path.lastIndexOf("/") + 1) || path;

export function createEditorTabsPort({
  registry,
  root,
}: EditorTabsPortOptions): EditorTabsPort {
  const tabState = (tab: HostTab, isActive: boolean): EditorTabState => {
    const isTerminal = tab.surfaceId === "terminal";
    return {
      id: tabKey(tab),
      label: isTerminal ? tab.id : basename(tab.id),
      input: isTerminal
        ? { kind: "terminal" }
        : { kind: "document", uri: documentUri(root, tab.id) },
      isDirty: !isTerminal && (registry.forPath(tab.id)?.isDirty() ?? false),
      // ttyx neither pins nor previews a tab.
      isPinned: false,
      isPreview: false,
      isActive,
    };
  };

  return {
    state() {
      const state = getSurfaceZonesState();
      // The group the user touched last is the active one; the center is the
      // active group while no tab is open at all.
      let activeHost: PaneHost = "center";
      let newest = Number.NEGATIVE_INFINITY;
      for (const host of PANE_HOSTS) {
        for (const tab of state.tabs[host]) {
          if (tab.lastActive > newest) {
            newest = tab.lastActive;
            activeHost = host;
          }
        }
      }

      const groups: EditorTabGroupState[] = [];
      for (const host of PANE_HOSTS) {
        const tabs = hostTabs(state, host);
        // The model always names an active group, so the active host is
        // reported even while it holds no tab.
        if (tabs.length === 0 && host !== activeHost) continue;
        const active = activeTabOf(state, host);
        groups.push({
          id: host,
          isActive: host === activeHost,
          viewColumn: VIEW_COLUMNS[host],
          tabs: tabs.map((tab) =>
            tabState(tab, active !== null && tabKey(active) === tabKey(tab)),
          ),
        });
      }
      return groups;
    },

    onDidChange(listener) {
      const stopZones = subscribeSurfaceZones(listener);
      const stopEditors = registry.onDidChange(listener);
      return () => {
        stopZones();
        stopEditors();
      };
    },

    closeTabs(tabIds) {
      const state = getSurfaceZonesState();
      let closed = true;
      for (const id of tabIds) {
        const ref = tabByKey(id);
        if (ref === null || hostOfTab(state, ref) === null) {
          closed = false;
          continue;
        }
        closeInstance(ref.surfaceId, ref.id);
      }
      return closed;
    },

    closeGroups(groupIds) {
      const state = getSurfaceZonesState();
      let closed = true;
      for (const id of groupIds) {
        if (!isPaneHost(id)) {
          closed = false;
          continue;
        }
        for (const tab of hostTabs(state, id)) {
          closeInstance(tab.surfaceId, tab.id);
        }
      }
      return closed;
    },
  };
}
