// Header anatomy for the editor surfaces, in the shape VSCode gives an editor:
// the located document as a breadcrumb bar, the caller's icon actions at the
// row's end, and an optional strip under the row for caller-owned notices (a
// save conflict, a failed write). Two editor verbs — split and copy path — are
// built in because every editor surface wants them; both are overridable or
// droppable, and the split action only appears once the caller can act on it.
// Which other actions exist, what they do and what the notice says stay the
// caller's business, exactly as in `FileView`'s `headerActions`. Kit-authored,
// no upstream counterpart.

import * as React from "react";

import { Button } from "../components/button";
import { useUiKitStrings } from "../i18n";
import { Icon } from "../icon/Icon";
import type { IconName } from "../icon/icons";
import {
  type ClipboardCopyResult,
  copyTextToClipboard,
} from "../lib/clipboard";
import { cn } from "../lib/utils";
import {
  type MonacoBreadcrumbIcon,
  type MonacoBreadcrumbSiblingsResolver,
  type MonacoBreadcrumbSymbol,
  MonacoBreadcrumbs,
} from "./breadcrumbs";

/** An icon sprite name, or a ready-made element to render in its place. */
export type EditorActionIcon = IconName | React.ReactElement;

/** One control in the header's action strip, given declaratively. */
export interface EditorAction {
  /** Stable key; also the hook a caller uses to replace a built-in action. */
  id: string;
  icon: EditorActionIcon;
  /** The exact VS Code codicon id when the icon came from one. */
  codicon?: string;
  /** Accessible name and hover text. The caller's strings, not the kit's. */
  label: string;
  onSelect?: () => void;
  disabled?: boolean;
  /** Renders as a pressed control (`aria-pressed`) rather than a plain verb. */
  toggled?: boolean;
  /** Prominent tone, for the row's one real action. */
  primary?: boolean;
}

export interface EditorHeaderProps {
  /** The located document, workspace-relative. Crumbs when set. */
  path?: string;
  /** Overrides the root crumb's label. */
  rootLabel?: string;
  /** Other locations this one is told apart from (same-named open files).
   * Named in the leaf's hover text; the crumbs themselves show every folder. */
  pathCandidates?: readonly string[];
  /** Crumbs become buttons when the caller can navigate them. */
  onPathNavigate?: (path: string) => void;
  /** Glyph before the file name; defaults to a generic file. */
  pathIcon?: MonacoBreadcrumbIcon;
  /** Makes each path level a dropdown of its siblings; selecting navigates. */
  pathSiblings?: MonacoBreadcrumbSiblingsResolver;
  /** The document's symbol tree, for the symbol trail and its menus. */
  symbols?: readonly MonacoBreadcrumbSymbol[];
  /** Ids from the symbol tree's root down to the symbol at the cursor. */
  activeSymbolIds?: readonly string[];
  /** Reveals a symbol the caller picks from a symbol crumb's menu. */
  onSymbolNavigate?: (id: string) => void;
  /** Paints the unsaved-changes marker after the file name. */
  dirty?: boolean;
  /** Opens a second editor pane; enables the built-in split action. */
  onSplit?: () => void;
  /** Overrides the built-in split action's fields, or drops it with `false`. */
  splitAction?: Partial<EditorAction> | false;
  /** Overrides the built-in copy-path action's fields, or drops it with
   * `false`. It renders whenever `path` is set and copies that path. */
  copyPathAction?: Partial<EditorAction> | false;
  /** Receives every built-in copy-path result, for a caller's toast. */
  onCopyPath?: (result: ClipboardCopyResult) => void;
  /** Icon actions for the row's end, rendered after the built-in ones. */
  actions?: readonly EditorAction[];
  /** Non-button content at the action strip's start: a select, a badge, a label. */
  headerExtra?: React.ReactNode;
  /** Caller-owned notice row under the header, e.g. a conflict bar. */
  banner?: React.ReactNode;
  className?: string;
}

/** The built-ins' stable ids, the hook a caller uses to replace them. */
const SPLIT_ACTION_ID = "split";
const COPY_PATH_ACTION_ID = "copy-path";

/** How long the copy action keeps its result label before returning to its verb. */
const COPY_FEEDBACK_MS = 1500;

type CopyState = "idle" | "copied" | "failed";

/** The copy verb's transient result, tagged with the path it belongs to: a
 * later document never inherits the previous one's "copied" label. */
type CopyFeedback = { path: string; state: Exclude<CopyState, "idle"> } | null;

function ActionIcon({
  icon,
  codicon,
}: {
  icon: EditorActionIcon;
  codicon?: string;
}) {
  return typeof icon === "string" ? (
    <Icon name={icon} codicon={codicon} className="size-3.5" />
  ) : (
    icon
  );
}

function ActionButton({ action }: { action: EditorAction }) {
  return (
    <Button
      data-slot="editor-header-action"
      type="button"
      size="xs"
      variant="ghost"
      className={cn(
        "size-6 p-0",
        action.primary
          ? "text-foreground"
          : "text-muted-foreground hover:text-foreground",
        action.toggled && "bg-interactive-hover text-foreground",
      )}
      aria-label={action.label}
      title={action.label}
      // Only a toggle announces a pressed state; a plain verb must not carry one.
      aria-pressed={action.toggled === undefined ? undefined : action.toggled}
      disabled={action.disabled}
      onClick={() => action.onSelect?.()}
    >
      <ActionIcon icon={action.icon} codicon={action.codicon} />
    </Button>
  );
}

/**
 * The row both editor surfaces wear above their canvas. Renders nothing when
 * there is neither a path nor any action or notice to place, so a caller that
 * uses no header props gets the chrome-less surface it had before.
 */
export function EditorHeader({
  path,
  rootLabel,
  pathCandidates,
  onPathNavigate,
  pathIcon,
  pathSiblings,
  symbols,
  activeSymbolIds,
  onSymbolNavigate,
  dirty,
  onSplit,
  splitAction,
  copyPathAction,
  onCopyPath,
  actions,
  headerExtra,
  banner,
  className,
}: EditorHeaderProps) {
  const strings = useUiKitStrings().editor;
  const [copyFeedback, setCopyFeedback] = React.useState<CopyFeedback>(null);
  const copyTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyState: CopyState =
    copyFeedback && copyFeedback.path === path ? copyFeedback.state : "idle";

  const clearCopyTimer = React.useCallback(() => {
    if (copyTimerRef.current === null) return;
    clearTimeout(copyTimerRef.current);
    copyTimerRef.current = null;
  }, []);

  React.useEffect(() => clearCopyTimer, [clearCopyTimer]);

  const copyPath = React.useCallback(async () => {
    if (!path) return;
    // The helper reaches for the clipboard and then `execCommand`; either can
    // throw in an embedding that forbids both, and a header verb must not
    // leave an unhandled rejection behind.
    let result: ClipboardCopyResult;
    try {
      result = await copyTextToClipboard(path);
    } catch (error) {
      result = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
    setCopyFeedback({ path, state: result.ok ? "copied" : "failed" });
    onCopyPath?.(result);
    clearCopyTimer();
    copyTimerRef.current = setTimeout(
      () => setCopyFeedback(null),
      COPY_FEEDBACK_MS,
    );
  }, [path, onCopyPath, clearCopyTimer]);

  const builtIns: EditorAction[] = [];

  if (splitAction !== false) {
    const runSplit = splitAction?.onSelect ?? onSplit;
    if (runSplit) {
      builtIns.push({
        id: SPLIT_ACTION_ID,
        icon: "layout-column",
        label: strings.splitAction,
        ...splitAction,
        onSelect: runSplit,
      });
    }
  }

  const copyEnabled = Boolean(path) && copyPathAction !== false;
  if (copyEnabled) {
    builtIns.push({
      id: COPY_PATH_ACTION_ID,
      icon:
        copyState === "copied"
          ? "check"
          : copyState === "failed"
            ? "error-warning"
            : "file-copy",
      label:
        copyState === "copied"
          ? strings.copyPathCopied
          : copyState === "failed"
            ? strings.copyPathFailed
            : strings.copyPathAction,
      ...copyPathAction,
      onSelect: copyPathAction?.onSelect ?? copyPath,
    });
  }

  const items = [...builtIns, ...(actions ?? [])];
  const hasActions = items.length > 0 || Boolean(headerExtra);

  if (!path && !hasActions && !banner) return null;

  return (
    <>
      <header
        data-slot="editor-header"
        className={cn(
          "flex h-7 shrink-0 items-center gap-2 border-b px-2 typography-meta text-foreground",
          className,
        )}
      >
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {path ? (
            <div
              data-slot="editor-path"
              className="flex min-w-0 items-center gap-1.5"
            >
              <MonacoBreadcrumbs
                path={path}
                rootLabel={rootLabel}
                candidates={pathCandidates}
                onNavigate={onPathNavigate}
                pathIcon={pathIcon}
                siblings={pathSiblings}
                symbols={symbols}
                activeSymbolIds={activeSymbolIds}
                onSymbolNavigate={onSymbolNavigate}
              />
            </div>
          ) : null}
          {dirty ? (
            <span
              data-slot="editor-header-dirty"
              role="img"
              aria-label={strings.unsaved}
              title={strings.unsaved}
              className="shrink-0 text-[10px] leading-none text-[var(--status-warning)]"
            >
              ●
            </span>
          ) : null}
        </div>
        {hasActions ? (
          <div
            data-slot="editor-header-actions"
            role="toolbar"
            aria-label={strings.actionsLabel}
            aria-orientation="horizontal"
            className="flex shrink-0 items-center gap-0.5"
          >
            {headerExtra}
            {items.map((action) => (
              <ActionButton key={action.id} action={action} />
            ))}
          </div>
        ) : null}
        {copyEnabled ? (
          <span
            data-slot="editor-header-copy-status"
            role="status"
            className="sr-only"
          >
            {copyState === "copied"
              ? strings.copyPathCopied
              : copyState === "failed"
                ? strings.copyPathFailed
                : ""}
          </span>
        ) : null}
      </header>
      {banner ? (
        <div
          data-slot="editor-header-banner"
          className="flex shrink-0 items-center gap-2 border-b bg-[var(--surface-muted)] px-3 py-1.5 typography-ui-label text-foreground"
        >
          {banner}
        </div>
      ) : null}
    </>
  );
}
