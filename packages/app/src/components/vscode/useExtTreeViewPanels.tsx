import { type ComponentType, useEffect, useRef } from "react";
import { VscListTree } from "react-icons/vsc";
import { useExtTreeViews } from "../../controller/ExtTreeViewController";
import { TreeViewPanel } from "../../dock/adapters/TreeViewPanel";
import { evictSurface } from "../../dock/controller/SurfaceZonesController";
import {
  getPanelById,
  registerSidebarPanel,
  type SidebarPanelDef,
  unregisterSidebarPanel,
  updateSidebarPanel,
} from "../../dock/surface/SidebarRegistry";

/**
 * Controller — keeps the registry in step with the views the followed
 * session's extensions register: one surface per view, in the bottom zone and
 * off the rail, coming and going with the view. The panel's content component
 * is created once per view and reused across re-registrations, so a title
 * change never remounts the tree and loses what the user had expanded.
 */

const panelIdOf = (viewId: string): string => `ext-view:${viewId}`;

const contents = new Map<string, ComponentType>();

function contentOf(viewId: string): ComponentType {
  const cached = contents.get(viewId);
  if (cached) return cached;
  // biome-ignore lint/correctness/noComponentHookFactories: created once per view and cached, so the panel's identity is stable across re-registrations
  const Content = () => <TreeViewPanel viewId={viewId} />;
  contents.set(viewId, Content);
  return Content;
}

export function useExtTreeViewPanels(): void {
  const { views } = useExtTreeViews();
  const owned = useRef<Set<string>>(new Set());

  useEffect(() => {
    const live = new Set(views.map((view) => view.viewId));
    for (const viewId of [...owned.current]) {
      if (live.has(viewId)) continue;
      owned.current.delete(viewId);
      const id = panelIdOf(viewId);
      unregisterSidebarPanel(id);
      evictSurface(id);
      contents.delete(viewId);
    }
    for (const view of views) {
      const id = panelIdOf(view.viewId);
      const panel: SidebarPanelDef = {
        id,
        icon: <VscListTree />,
        label: view.title,
        description:
          view.description ??
          "A view an extension contributes to the workspace.",
        content: contentOf(view.viewId),
        defaultZone: "bottom",
        hiddenFromRail: true,
      };
      if (!owned.current.has(view.viewId)) {
        registerSidebarPanel(panel);
        owned.current.add(view.viewId);
        continue;
      }
      // Items, badges and messages move often; only a retitled view touches
      // the registry.
      const registered = getPanelById(id);
      if (
        registered?.label !== panel.label ||
        registered?.description !== panel.description
      ) {
        updateSidebarPanel(panel);
      }
    }
  }, [views]);

  useEffect(
    () => () => {
      for (const viewId of [...owned.current]) {
        const id = panelIdOf(viewId);
        unregisterSidebarPanel(id);
        evictSurface(id);
        contents.delete(viewId);
      }
      owned.current.clear();
    },
    [],
  );
}
