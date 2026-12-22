// The dock's surface for one extension view: the items of the view an
// extension registered with `vscode.window.createTreeView`, pulled from the
// extension host. Everything the user does here is reported back — expansion,
// selection, checkbox state and visibility — so the extension's own view
// state stays the truth it was written against. Which view a panel shows is
// the registering surface's choice; the panel itself is registered per view.

import { Checkbox, EmptyState, Icon } from "@ttyx/ui-kit";
import {
  type ReactElement,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  type ExtTreeViewsApi,
  useExtTreeViews,
} from "../../controller/ExtTreeViewController";
import type {
  LspTreeChildren,
  LspTreeItem,
  LspTreeView,
} from "../../lsp/sessionManager";
import { codiconIcon } from "./extStatusBarContent";

/** What one view currently shows: its items by parent, and what failed. */
interface TreeData {
  items: Map<string | null, LspTreeItem[]>;
  errors: Map<string | null, string>;
}

const EMPTY_DATA: TreeData = { items: new Map(), errors: new Map() };
const NO_HANDLES: ReadonlySet<string> = new Set();

type Pull = (handles?: readonly string[]) => Promise<LspTreeChildren>;

/**
 * Pulls `start` — the view's roots when null — and then every handle below it
 * that reads as expanded, until nothing new is left to ask for. An item that
 * arrives expanded (`collapsibleState` 2) counts as expanded from the start,
 * the way VS Code opens such an item.
 */
async function pullTree(
  data: TreeData,
  start: readonly string[] | null,
  expanded: ReadonlySet<string>,
  pull: Pull,
): Promise<void> {
  let frontier = start;
  for (;;) {
    const result = await pull(frontier ?? undefined);
    const parents: readonly (string | null)[] = frontier ?? [null];
    const asked = new Set<string | null>(parents);
    for (const parent of parents) data.items.set(parent, []);
    for (const item of result.items) {
      if (!asked.has(item.parentHandle)) continue;
      data.items.get(item.parentHandle)?.push(item);
    }
    for (const error of result.errors)
      data.errors.set(error.handle, error.message);

    const next: string[] = [];
    for (const parent of parents) {
      for (const item of data.items.get(parent) ?? []) {
        if (item.collapsibleState === 0) continue;
        if (!expanded.has(item.handle) && item.collapsibleState !== 2) continue;
        if (data.items.has(item.handle)) continue;
        next.push(item.handle);
      }
    }
    if (next.length === 0) return;
    frontier = next;
  }
}

/** Every handle the loaded items still carry. */
function presentHandles(data: TreeData): Set<string> {
  const handles = new Set<string>();
  for (const list of data.items.values())
    for (const item of list) handles.add(item.handle);
  return handles;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const ROW =
  "flex w-full items-center gap-1 rounded px-1 py-0.5 text-left typography-ui-label text-foreground hover:bg-[var(--interactive-hover)]";
const SELECTED_ROW = "bg-[var(--interactive-active)]";
const TWISTY = "flex size-4 shrink-0 items-center justify-center";
const MUTED = "text-muted-foreground";

interface SectionProps {
  view: LspTreeView;
  presetId: string;
  path: string;
  api: ExtTreeViewsApi;
}

function TreeViewSection({
  view,
  presetId,
  path,
  api,
}: SectionProps): ReactElement {
  const { viewId, title, description, message, badge, revision } = view;
  const [data, setData] = useState<TreeData>(EMPTY_DATA);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(NO_HANDLES);
  const [selected, setSelected] = useState<string | null>(null);
  const expandedRef = useRef(expanded);
  const apiRef = useRef(api);
  useEffect(() => {
    expandedRef.current = expanded;
  }, [expanded]);
  useEffect(() => {
    apiRef.current = api;
  }, [api]);

  // A refresh — or another session serving the followed editor — re-pulls
  // everything the view shows.
  useEffect(() => {
    let cancelled = false;
    const fresh: TreeData = { items: new Map(), errors: new Map() };
    void (async () => {
      try {
        await pullTree(fresh, null, expandedRef.current, (handles) =>
          apiRef.current.children(viewId, handles),
        );
        if (cancelled) return;
        setData(fresh);
        const present = presentHandles(fresh);
        setExpanded((current) => {
          const kept = [...current].filter((handle) => present.has(handle));
          return kept.length === current.size ? current : new Set(kept);
        });
      } catch (error) {
        if (cancelled) return;
        fresh.errors.set(null, messageOf(error));
        setData(fresh);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [viewId, revision, presetId, path]);

  // The view is on screen exactly as long as its section is.
  useEffect(() => {
    apiRef.current.setVisible(viewId, true);
    return () => apiRef.current.setVisible(viewId, false);
  }, [viewId]);

  const toggle = (item: LspTreeItem): void => {
    const next = !expanded.has(item.handle);
    api.setExpanded(viewId, item.handle, next);
    const nextExpanded = new Set(expanded);
    if (next) nextExpanded.add(item.handle);
    else nextExpanded.delete(item.handle);
    setExpanded(nextExpanded);
    if (!next || data.items.has(item.handle)) return;

    const working: TreeData = {
      items: new Map(data.items),
      errors: new Map(data.errors),
    };
    void pullTree(working, [item.handle], nextExpanded, (handles) =>
      api.children(viewId, handles),
    )
      .then(() => setData(working))
      .catch((error: unknown) => {
        working.errors.set(item.handle, messageOf(error));
        setData(working);
      });
  };

  const select = (item: LspTreeItem): void => {
    setSelected(item.handle);
    api.setSelection(viewId, [item.handle], item.handle);
    if (item.command) api.activate(item.command);
  };

  const check = (item: LspTreeItem, checked: boolean): void => {
    api.setCheckbox(viewId, [{ handle: item.handle, checked }]);
    const items = new Map(data.items);
    for (const [parent, list] of items) {
      const index = list.findIndex(
        (candidate) => candidate.handle === item.handle,
      );
      if (index < 0) continue;
      const copy = [...list];
      copy[index] = {
        ...item,
        checkbox: { checked, tooltip: item.checkbox?.tooltip ?? null },
      };
      items.set(parent, copy);
    }
    setData({ items, errors: data.errors });
  };

  const rows = (parent: string | null, level: number): ReactNode =>
    (data.items.get(parent) ?? []).map((item) => {
      const expandable = item.collapsibleState !== 0;
      const isExpanded = expanded.has(item.handle);
      const icon = item.themeIcon ? codiconIcon(item.themeIcon.id) : null;
      const failure = data.errors.get(item.handle);
      return (
        <div key={item.handle}>
          <div
            role="treeitem"
            aria-level={level}
            aria-expanded={expandable ? isExpanded : undefined}
            aria-selected={selected === item.handle}
            aria-label={item.accessibilityLabel ?? undefined}
            data-tree-item={item.handle}
            tabIndex={0}
            title={item.tooltip?.markdown}
            className={`${ROW} ${selected === item.handle ? SELECTED_ROW : ""}`}
            style={{ paddingInlineStart: `${(level - 1) * 12 + 4}px` }}
            onClick={() => select(item)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                select(item);
              } else if (
                event.key === "ArrowRight" &&
                expandable &&
                !isExpanded
              ) {
                toggle(item);
              } else if (
                event.key === "ArrowLeft" &&
                expandable &&
                isExpanded
              ) {
                toggle(item);
              }
            }}
          >
            <span className={TWISTY}>
              {expandable ? (
                <button
                  type="button"
                  tabIndex={-1}
                  aria-label={isExpanded ? "Collapse" : "Expand"}
                  className="flex size-4 items-center justify-center"
                  onClick={(event) => {
                    event.stopPropagation();
                    toggle(item);
                  }}
                >
                  <Icon
                    name={isExpanded ? "arrow-down-s" : "arrow-right-s"}
                    className="size-3.5"
                  />
                </button>
              ) : null}
            </span>
            {icon ? (
              <Icon
                name={icon.icon ?? undefined}
                codicon={icon.codicon}
                className={`size-3.5 ${icon.spin ? "animate-spin" : ""}`}
              />
            ) : null}
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            {item.description ? (
              <span className={`min-w-0 truncate ${MUTED}`}>
                {item.description}
              </span>
            ) : null}
            {item.checkbox ? (
              <Checkbox
                checked={item.checkbox.checked}
                onChange={(checked) => check(item, checked)}
                ariaLabel={item.checkbox.tooltip ?? item.label}
              />
            ) : null}
          </div>
          {expandable && isExpanded ? (
            <div role="group">{rows(item.handle, level + 1)}</div>
          ) : null}
          {failure ? (
            <p role="note" className={`px-2 py-0.5 typography-micro ${MUTED}`}>
              {failure}
            </p>
          ) : null}
        </div>
      );
    });

  return (
    <section className="flex min-h-0 flex-col" data-ext-view={viewId}>
      <header className="flex h-7 shrink-0 items-center gap-2 px-2 typography-ui-label text-foreground">
        <h3 className="min-w-0 flex-1 truncate font-medium">{title}</h3>
        {description ? (
          <span className={`min-w-0 truncate ${MUTED}`}>{description}</span>
        ) : null}
        {badge ? (
          <span
            className="shrink-0 rounded-full bg-[var(--interactive-active)] px-1.5 typography-micro"
            title={badge.tooltip ?? undefined}
          >
            {badge.value}
          </span>
        ) : null}
      </header>
      {message ? (
        <p className={`px-2 py-1 typography-micro ${MUTED}`}>{message}</p>
      ) : null}
      {data.errors.get(null) ? (
        <p role="note" className={`px-2 py-1 typography-micro ${MUTED}`}>
          {data.errors.get(null)}
        </p>
      ) : null}
      <div role="tree" aria-label={title} className="min-h-0 flex-1">
        {rows(null, 1)}
      </div>
    </section>
  );
}

/** The one view this panel was registered for, as its section. */
export function TreeViewPanel({ viewId }: { viewId: string }): ReactElement {
  const api = useExtTreeViews();
  const { presetId, path, views } = api;
  const view = views.find((candidate) => candidate.viewId === viewId);
  if (presetId === null || path === null || view === undefined) {
    return (
      <EmptyState
        icon="node-tree"
        title="No extension views"
        description="Views an extension contributes appear here."
      />
    );
  }
  return (
    <div className="flex h-full min-h-0 flex-col overflow-y-auto">
      <TreeViewSection view={view} presetId={presetId} path={path} api={api} />
    </div>
  );
}
