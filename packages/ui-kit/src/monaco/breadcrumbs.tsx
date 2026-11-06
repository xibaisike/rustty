// VSCode's breadcrumb bar, bounded: one line of path segments separated by
// chevrons, a file glyph on the leaf, and — when the caller can supply them —
// a dropdown of each level's siblings and the document's symbol path up to the
// cursor. Distinct from `FilePathHeader` (root, folders, then the
// disambiguating suffix) because editor chrome reads like the editor, not like
// the file tree. Kit-authored, no upstream counterpart.

import * as React from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../components/dropdown-menu";
import { useUiKitStrings } from "../i18n";
import { Icon } from "../icon/Icon";
import type { IconName } from "../icon/icons";
import {
  getDisambiguatingFolders,
  getParentDirectory,
  normalizeFilePath,
  splitPathIntoCrumbs,
} from "../lib/path-utils";
import { cn } from "../lib/utils";

/** A sprite name, or a ready-made element for a consumer icon theme. */
export type MonacoBreadcrumbIcon = IconName | React.ReactElement;

/** One entry in a path level's sibling dropdown. */
export interface MonacoBreadcrumbSibling {
  /** The path the entry opens; handed to `onNavigate`. */
  path: string;
  /** Display name, without folders. */
  name: string;
  /** Overrides the folder/file glyph. */
  icon?: MonacoBreadcrumbIcon;
  /** Paints a folder glyph; the caller knows what a node is. */
  folder?: boolean;
  /** Marks the entry that is the current document or folder. */
  current?: boolean;
}

/** A level's siblings, or a promise for them while a caller loads a folder. */
export type MonacoBreadcrumbSiblings =
  | readonly MonacoBreadcrumbSibling[]
  | Promise<readonly MonacoBreadcrumbSibling[]>;

/** Lists a folder's children; `""` asks for the workspace root. Called each
 * time that level's menu opens, so a live tree stays current. */
export type MonacoBreadcrumbSiblingsResolver = (
  path: string,
) => MonacoBreadcrumbSiblings;

/** One symbol in the caller's document-symbol tree (the Outline model). */
export interface MonacoBreadcrumbSymbol {
  /** Stable id; `activeSymbolIds` and `onSymbolNavigate` speak in these. */
  id: string;
  name: string;
  /** Overrides the generic symbol glyph. */
  icon?: MonacoBreadcrumbIcon;
  children?: readonly MonacoBreadcrumbSymbol[];
}

/** The glyph a symbol gets when the caller does not theme it. */
const DEFAULT_SYMBOL_ICON: IconName = "braces";

function Glyph({
  icon,
  className,
}: {
  icon: MonacoBreadcrumbIcon;
  className: string;
}) {
  return typeof icon === "string" ? (
    <Icon name={icon} className={className} />
  ) : (
    icon
  );
}

/** Walks [`symbols`] along [`ids`], keeping each level's siblings for its menu.
 * An id that no longer exists ends the trail there: the crumbs that remain are
 * still the truth, and a stale id never blanks the whole bar. */
function resolveSymbolTrail(
  symbols: readonly MonacoBreadcrumbSymbol[],
  ids: readonly string[],
): {
  symbol: MonacoBreadcrumbSymbol;
  siblings: readonly MonacoBreadcrumbSymbol[];
}[] {
  const trail: {
    symbol: MonacoBreadcrumbSymbol;
    siblings: readonly MonacoBreadcrumbSymbol[];
  }[] = [];
  let level = symbols;
  for (const id of ids) {
    const symbol = level.find((candidate) => candidate.id === id);
    if (!symbol) break;
    trail.push({ symbol, siblings: level });
    level = symbol.children ?? [];
  }
  return trail;
}

/** Loads one folder's entries, once per open. A rejected lookup reads as an
 * empty level rather than a stuck spinner; the caller owns reporting why. */
function useFolderEntries(
  resolve: MonacoBreadcrumbSiblingsResolver,
  path: string,
) {
  const [entries, setEntries] = React.useState<
    readonly MonacoBreadcrumbSibling[] | null
  >(null);
  const [loading, setLoading] = React.useState(false);
  const requestRef = React.useRef(0);

  const load = React.useCallback(() => {
    const request = ++requestRef.current;
    const result = resolve(path);
    if (Array.isArray(result)) {
      setEntries(result);
      setLoading(false);
      return;
    }
    setEntries(null);
    setLoading(true);
    void Promise.resolve(result).then(
      (nextEntries) => {
        if (requestRef.current !== request) return;
        setEntries(nextEntries);
        setLoading(false);
      },
      () => {
        if (requestRef.current !== request) return;
        setEntries([]);
        setLoading(false);
      },
    );
  }, [resolve, path]);

  return { entries, loading, load };
}

/** One folder's rows: files navigate, folders open their own level beside it.
 * `levelPath` is the crumb (or folder) being browsed, so its entry reads as
 * current while the menu is open. */
function SiblingMenuLevel({
  entries,
  loading,
  resolve,
  currentPath,
  levelPath,
  onNavigate,
}: {
  entries: readonly MonacoBreadcrumbSibling[] | null;
  loading: boolean;
  resolve: MonacoBreadcrumbSiblingsResolver;
  currentPath: string;
  levelPath: string;
  onNavigate: (path: string) => void;
}) {
  const strings = useUiKitStrings().editor;

  if (loading) {
    return (
      <DropdownMenuItem
        data-slot="monaco-breadcrumbs-menu-loading"
        disabled
        className="text-muted-foreground"
      >
        {strings.breadcrumbLoading}
      </DropdownMenuItem>
    );
  }
  if (entries?.length === 0) {
    return (
      <DropdownMenuItem
        data-slot="monaco-breadcrumbs-menu-empty"
        disabled
        className="text-muted-foreground"
      >
        {strings.breadcrumbEmpty}
      </DropdownMenuItem>
    );
  }
  return (
    <>
      {entries?.map((entry) =>
        entry.folder ? (
          <FolderMenu
            key={entry.path}
            entry={entry}
            current={entry.current || entry.path === levelPath}
            resolve={resolve}
            currentPath={currentPath}
            onNavigate={onNavigate}
          />
        ) : (
          <DropdownMenuItem
            key={entry.path}
            data-slot="monaco-breadcrumbs-menu-item"
            onSelect={() => onNavigate(entry.path)}
          >
            <Glyph
              icon={entry.icon ?? "file-2"}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{entry.name}</span>
            {entry.current ||
            entry.path === levelPath ||
            entry.path === currentPath ? (
              <Icon name="check" className="ms-auto size-3" />
            ) : null}
          </DropdownMenuItem>
        ),
      )}
    </>
  );
}

/** A folder row keeps the picker alive: opening it lists that folder's
 * entries instead of closing on a path that cannot be opened as a file. */
function FolderMenu({
  entry,
  current,
  resolve,
  currentPath,
  onNavigate,
}: {
  entry: MonacoBreadcrumbSibling;
  /** The folder is the crumb (or file) this level is centred on. */
  current: boolean;
  resolve: MonacoBreadcrumbSiblingsResolver;
  currentPath: string;
  onNavigate: (path: string) => void;
}) {
  const { entries, loading, load } = useFolderEntries(resolve, entry.path);
  return (
    <DropdownMenuSub
      onOpenChange={(nextOpen) => {
        if (nextOpen) load();
      }}
    >
      <DropdownMenuSubTrigger
        data-slot="monaco-breadcrumbs-menu-item"
        data-folder=""
      >
        <Glyph
          icon={entry.icon ?? "folder-2"}
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="truncate">{entry.name}</span>
        {current || entry.path === currentPath ? (
          <Icon name="check" className="ms-auto size-3" />
        ) : null}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        data-slot="monaco-breadcrumbs-menu"
        aria-label={entry.name}
        className="max-h-80 min-w-44 overflow-y-auto"
      >
        <SiblingMenuLevel
          entries={entries}
          loading={loading}
          resolve={resolve}
          currentPath={currentPath}
          levelPath={entry.path}
          onNavigate={onNavigate}
        />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

function SiblingMenu({
  trigger,
  label,
  resolve,
  startPath,
  levelPath,
  currentPath,
  onNavigate,
}: {
  trigger: React.ReactElement;
  /** The level's name, so the menu is not just an unnamed "menu" to a reader. */
  label: string;
  /** Lists the folder that holds this level, so the menu is its siblings. */
  resolve: MonacoBreadcrumbSiblingsResolver;
  startPath: string;
  /** The crumb this level belongs to; its entry stays marked while browsing. */
  levelPath: string;
  currentPath: string;
  onNavigate: (path: string) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const { entries, loading, load } = useFolderEntries(resolve, startPath);

  const handleOpenChange = React.useCallback(
    (nextOpen: boolean) => {
      setOpen(nextOpen);
      if (nextOpen) load();
    },
    [load],
  );

  return (
    <DropdownMenu open={open} onOpenChange={handleOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        data-slot="monaco-breadcrumbs-menu"
        aria-label={label}
        align="start"
        className="max-h-80 min-w-44 overflow-y-auto"
      >
        <SiblingMenuLevel
          entries={entries}
          loading={loading}
          resolve={resolve}
          currentPath={currentPath}
          levelPath={levelPath}
          onNavigate={onNavigate}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Same level, and everything below it: the menu a symbol crumb opens. Rows
 * are indented by depth so a parent and its members stay distinguishable
 * without turning the menu into a second tree. */
function SymbolMenuEntries({
  symbols,
  activeIds,
  onNavigate,
  depth = 0,
}: {
  symbols: readonly MonacoBreadcrumbSymbol[];
  activeIds: readonly string[] | undefined;
  onNavigate: (id: string) => void;
  depth?: number;
}) {
  return (
    <>
      {symbols.map((symbol) => (
        <React.Fragment key={symbol.id}>
          <DropdownMenuItem
            data-slot="monaco-breadcrumbs-menu-item"
            // Inline start padding, not a margin: RTL indents the same way.
            style={{ paddingInlineStart: 8 + depth * 12 }}
            onSelect={() => onNavigate(symbol.id)}
          >
            <Glyph
              icon={symbol.icon ?? DEFAULT_SYMBOL_ICON}
              className="size-3.5 shrink-0 text-muted-foreground"
            />
            <span className="truncate">{symbol.name}</span>
            {activeIds?.includes(symbol.id) ? (
              <Icon name="check" className="ms-auto size-3" />
            ) : null}
          </DropdownMenuItem>
          {symbol.children?.length ? (
            <SymbolMenuEntries
              symbols={symbol.children}
              activeIds={activeIds}
              onNavigate={onNavigate}
              depth={depth + 1}
            />
          ) : null}
        </React.Fragment>
      ))}
    </>
  );
}

function SymbolMenu({
  trigger,
  label,
  symbols,
  activeIds,
  onNavigate,
}: {
  trigger: React.ReactElement;
  /** The symbol the menu belongs to, as the reader's context. */
  label: string;
  symbols: readonly MonacoBreadcrumbSymbol[];
  activeIds: readonly string[] | undefined;
  onNavigate: (id: string) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        data-slot="monaco-breadcrumbs-menu"
        aria-label={label}
        align="start"
        className="max-h-80 min-w-44 overflow-y-auto"
      >
        <SymbolMenuEntries
          symbols={symbols}
          activeIds={activeIds}
          onNavigate={onNavigate}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export interface MonacoBreadcrumbsProps
  extends Omit<React.ComponentProps<"nav">, "children"> {
  /** The located document, workspace-relative. */
  path: string;
  /** Overrides the first crumb's label (default `strings.editor.root`). */
  rootLabel?: string;
  /** Other locations this one is told apart from (same-named open files). The
   * crumbs already show every folder, so the run that separates them is kept
   * for the leaf's hover text rather than painted a second time. */
  candidates?: readonly string[];
  /** Crumbs become buttons when the caller can navigate them. With `siblings`
   * a button opens that level's menu instead of navigating immediately. */
  onNavigate?: (path: string) => void;
  /** Glyph before the file name; defaults to a generic file. */
  pathIcon?: MonacoBreadcrumbIcon;
  /** Makes every path level a dropdown of its siblings, read from the folder
   * that contains it (`""` is the workspace root). Called on open, and may load
   * asynchronously. */
  siblings?: MonacoBreadcrumbSiblingsResolver;
  /** The document's symbol tree, as its language service reports it. */
  symbols?: readonly MonacoBreadcrumbSymbol[];
  /** Ids from the tree's root down to the symbol at the cursor. */
  activeSymbolIds?: readonly string[];
  /** Reveals a symbol; supplied with `activeSymbolIds` and `symbols`. */
  onSymbolNavigate?: (id: string) => void;
}

/**
 * The editor row's located document, VSCode style: root, then a chevron and a
 * segment per folder, ending with the file's glyph and name — and, when the
 * caller has them, the symbol path up to the cursor. Segments clip before the
 * row does; the leaf keeps its width so the file (or symbol) stays named.
 */
export function MonacoBreadcrumbs({
  path,
  rootLabel,
  candidates,
  onNavigate,
  pathIcon = "file-2",
  siblings,
  symbols,
  activeSymbolIds,
  onSymbolNavigate,
  className,
  ...props
}: MonacoBreadcrumbsProps) {
  const strings = useUiKitStrings().editor;
  const crumbs = React.useMemo(() => splitPathIntoCrumbs(path), [path]);
  const cleanPath = React.useMemo(() => normalizeFilePath(path), [path]);

  const symbolTrail = React.useMemo(
    () => resolveSymbolTrail(symbols ?? [], activeSymbolIds ?? []),
    [symbols, activeSymbolIds],
  );

  const leafTitle = React.useMemo(() => {
    const all = [path, ...(candidates ?? [])].filter(Boolean);
    const suffix =
      all.length > 1 ? getDisambiguatingFolders(all).get(path) : undefined;
    return suffix ? `${cleanPath} · ${suffix}` : cleanPath;
  }, [path, candidates, cleanPath]);

  const itemClass = (active: boolean, interactive: boolean) =>
    cn(
      "inline-flex h-5 min-w-0 items-center gap-1 rounded-[3px] px-1 text-start align-middle",
      interactive &&
        "hover:bg-interactive-hover hover:text-foreground focus-visible:bg-interactive-hover focus-visible:outline-none aria-expanded:bg-interactive-active",
      active
        ? "max-w-64 shrink-0 font-medium text-foreground"
        : "max-w-40 shrink text-muted-foreground",
    );

  const pathItem = (
    itemPath: string,
    name: string,
    index: number,
    title: string | undefined,
  ) => {
    const fileLeaf = symbolTrail.length === 0 && index === crumbs.length;
    const root = index === 0;
    const active = symbolTrail.length === 0 && fileLeaf;
    const interactive = Boolean(onNavigate);
    const content = (
      <>
        {fileLeaf && !root ? (
          <Glyph icon={pathIcon} className="size-3.5 shrink-0 opacity-80" />
        ) : null}
        <span className="truncate">{name}</span>
      </>
    );
    const shared = {
      "data-slot": "monaco-breadcrumbs-item",
      "data-root": root && crumbs.length === 0 ? true : undefined,
      "aria-current": active ? ("page" as const) : undefined,
      title,
      className: itemClass(active, interactive),
    };

    if (onNavigate && siblings) {
      return (
        <SiblingMenu
          key={itemPath || "root"}
          trigger={
            <button type="button" {...shared}>
              {content}
            </button>
          }
          label={name}
          resolve={siblings}
          startPath={getParentDirectory(itemPath)}
          levelPath={itemPath}
          currentPath={cleanPath}
          onNavigate={onNavigate}
        />
      );
    }
    if (onNavigate) {
      return (
        <button
          key={itemPath || "root"}
          type="button"
          {...shared}
          onClick={() => onNavigate(itemPath)}
        >
          {content}
        </button>
      );
    }
    return (
      <span key={itemPath || "root"} {...shared}>
        {content}
      </span>
    );
  };

  const renderSymbol = (
    entry: {
      symbol: MonacoBreadcrumbSymbol;
      siblings: readonly MonacoBreadcrumbSymbol[];
    },
    index: number,
  ) => {
    const active = index === symbolTrail.length - 1;
    const interactive = Boolean(onSymbolNavigate);
    const content = (
      <>
        <Glyph
          icon={entry.symbol.icon ?? DEFAULT_SYMBOL_ICON}
          className="size-3.5 shrink-0 opacity-80"
        />
        <span className="truncate">{entry.symbol.name}</span>
      </>
    );
    const shared = {
      "data-slot": "monaco-breadcrumbs-symbol",
      "aria-current": active ? ("page" as const) : undefined,
      title: entry.symbol.name,
      className: itemClass(active, interactive),
    };
    return onSymbolNavigate ? (
      <SymbolMenu
        key={entry.symbol.id}
        trigger={
          <button type="button" {...shared}>
            {content}
          </button>
        }
        label={entry.symbol.name}
        symbols={entry.siblings}
        activeIds={activeSymbolIds}
        onNavigate={onSymbolNavigate}
      />
    ) : (
      <span key={entry.symbol.id} {...shared}>
        {content}
      </span>
    );
  };

  return (
    <nav
      data-slot="monaco-breadcrumbs"
      aria-label={strings.breadcrumbLabel}
      className={cn(
        "flex min-w-0 items-center gap-0.5 overflow-hidden",
        className,
      )}
      {...props}
    >
      {pathItem("", rootLabel ?? strings.root, 0, undefined)}
      {crumbs.map((crumb, index) => (
        <React.Fragment key={`path-${crumb.path}`}>
          <Icon
            name="arrow-right-s"
            data-slot="monaco-breadcrumbs-separator"
            className="size-3 shrink-0 text-muted-foreground/60"
          />
          {pathItem(
            crumb.path,
            crumb.name,
            index + 1,
            index === crumbs.length - 1 ? leafTitle : undefined,
          )}
        </React.Fragment>
      ))}

      {symbolTrail.map((entry, index) => (
        <React.Fragment key={`symbol-${entry.symbol.id}`}>
          <Icon
            name="arrow-right-s"
            data-slot="monaco-breadcrumbs-separator"
            className="size-3 shrink-0 text-muted-foreground/60"
          />
          {renderSymbol(entry, index)}
        </React.Fragment>
      ))}
    </nav>
  );
}
