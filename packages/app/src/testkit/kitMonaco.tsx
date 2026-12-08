// Test seam for `@ttyx/ui-kit/monaco` in app tests: the real surfaces need a
// served monaco artifact and a browser DOM jsdom can't provide, so these
// stand-ins capture the props the app hands the kit surfaces (letting tests
// drive edits via onChange/onSave and assert payload/document wiring)
// without loading anything.
//
// The header row is part of the contract the app relies on, so the seam
// renders it too: crumbs for the path, the caller's icon actions, the unsaved
// marker, the caller's notice under the row. It mirrors the kit's rule for the
// built-in save action (appended for a save callback the caller has not
// restated) and the kit's `data-slot` names, so a header regression shows up
// as a failing app test instead of a silently blank row.

import type {
  LspDocumentBinding,
  MonacoBreadcrumbSymbol,
} from "@ttyx/ui-kit/monaco";
import { Fragment, type ReactNode } from "react";

/** Mirrors the kit's `EditorAction`, minus the icon node the DOM stub skips. */
export interface SeamAction {
  id: string;
  label: string;
  onSelect?: () => void;
  disabled?: boolean;
  toggled?: boolean;
  primary?: boolean;
}

/** One entry in a breadcrumb level's dropdown, as the kit consumes it. */
export interface SeamSibling {
  path: string;
  name: string;
  folder?: boolean;
  current?: boolean;
}

/** Header props, under the names the kit surfaces use. */
interface SeamHeaderProps {
  path?: string;
  rootLabel?: string;
  pathCandidates?: readonly string[];
  onPathNavigate?: (path: string) => void;
  pathSiblings?: (
    path: string,
  ) => readonly SeamSibling[] | Promise<readonly SeamSibling[]>;
  dirty?: boolean;
  actions?: readonly SeamAction[];
  headerExtra?: ReactNode;
  banner?: ReactNode;
}

export interface CapturedCodeEditorProps extends SeamHeaderProps {
  value: string;
  language?: string;
  readOnly?: boolean;
  onChange?: (next: string) => void;
  onSave?: () => void;
  options?: unknown;
  /** `Partial<EditorAction> | false` in the kit. */
  saveAction?: Partial<SeamAction> | false;
  /** The LSP document binding the app attached, if any (kit: `lsp`). */
  lsp?: LspDocumentBinding | null;
  /** Breadcrumb symbol trail props, when an attached session supplies them. */
  symbols?: readonly MonacoBreadcrumbSymbol[];
  activeSymbolIds?: readonly string[];
  onSymbolNavigate?: (id: string) => void;
  /** Cross-file LSP navigation delegate (kit: `onOpenResource`). */
  onOpenResource?: (
    uri: string,
    selection: { line: number; column: number } | null,
  ) => boolean | Promise<boolean>;
  /** Navigation reveal intent (kit: `reveal`). */
  reveal?: { line: number; column: number } | null;
}

export interface CapturedDiffEditorProps extends SeamHeaderProps {
  original: string;
  modified: string;
  language?: string;
  unified?: boolean;
  readOnly?: boolean;
  options?: unknown;
}

const registry = {
  codeEditor: [] as CapturedCodeEditorProps[],
  diffEditor: [] as CapturedDiffEditorProps[],
};

export function resetKitMonacoCapture(): void {
  registry.codeEditor.length = 0;
  registry.diffEditor.length = 0;
}

export function latestCodeEditorProps(): CapturedCodeEditorProps | undefined {
  return registry.codeEditor[registry.codeEditor.length - 1];
}

export function latestDiffEditorProps(): CapturedDiffEditorProps | undefined {
  return registry.diffEditor[registry.diffEditor.length - 1];
}

/** The caller's actions plus the kit's built-in save, resolved the same way. */
function resolveActions(props: CapturedCodeEditorProps): SeamAction[] {
  const items = [...(props.actions ?? [])];
  if (props.saveAction === false) return items;
  const run = props.saveAction?.onSelect ?? props.onSave;
  if (!run) return items;
  if (items.some((action) => action.id === "save")) return items;
  items.push({
    id: "save",
    label: "Save",
    disabled: props.dirty === false,
    onSelect: () => run(),
    ...props.saveAction,
  });
  return items;
}

export function EditorHeader({
  path,
  rootLabel = "workspace",
  onPathNavigate,
  dirty,
  actions = [],
  headerExtra,
  banner,
}: SeamHeaderProps) {
  const segments = path ? path.split("/").filter(Boolean) : [];
  const hasActions = actions.length > 0 || Boolean(headerExtra);
  if (!path && !hasActions && !banner) return null;

  const crumb = (name: string, target: string) =>
    onPathNavigate ? (
      <button
        type="button"
        data-slot="file-path-header-crumb"
        onClick={() => onPathNavigate(target)}
      >
        {name}
      </button>
    ) : (
      <span data-slot="file-path-header-crumb">{name}</span>
    );

  return (
    <>
      <header data-slot="editor-header">
        <div className="min-w-0 flex-1">
          {path ? (
            <nav data-slot="editor-path" aria-label="File path">
              {crumb(rootLabel, "")}
              {segments.map((name, index) => (
                <Fragment key={`${name}-${index}`}>
                  <span data-slot="file-path-header-separator">/</span>
                  {crumb(name, segments.slice(0, index + 1).join("/"))}
                </Fragment>
              ))}
            </nav>
          ) : null}
          {dirty ? (
            <span
              data-slot="editor-header-dirty"
              role="img"
              aria-label="Unsaved changes"
            >
              ●
            </span>
          ) : null}
        </div>
        {hasActions ? (
          <div
            data-slot="editor-header-actions"
            role="toolbar"
            aria-label="Editor actions"
          >
            {headerExtra}
            {actions.map((action) => (
              <button
                key={action.id}
                type="button"
                data-slot="editor-header-action"
                aria-label={action.label}
                aria-pressed={action.toggled}
                disabled={action.disabled}
                onClick={() => action.onSelect?.()}
              >
                {action.label}
              </button>
            ))}
          </div>
        ) : null}
      </header>
      {banner ? <div data-slot="editor-header-banner">{banner}</div> : null}
    </>
  );
}

export function CodeEditor(props: CapturedCodeEditorProps) {
  registry.codeEditor.push(props);
  return (
    <div data-testid="kit-monaco-stub" data-language={props.language ?? ""}>
      <EditorHeader
        path={props.path}
        rootLabel={props.rootLabel}
        pathCandidates={props.pathCandidates}
        onPathNavigate={props.onPathNavigate}
        dirty={props.dirty}
        headerExtra={props.headerExtra}
        banner={props.banner}
        actions={resolveActions(props)}
      />
    </div>
  );
}

export function DiffEditor(props: CapturedDiffEditorProps) {
  registry.diffEditor.push(props);
  return (
    <div
      data-testid="kit-monaco-diff-stub"
      data-language={props.language ?? ""}
      data-unified={String(props.unified)}
    >
      <EditorHeader
        path={props.path}
        rootLabel={props.rootLabel}
        pathCandidates={props.pathCandidates}
        onPathNavigate={props.onPathNavigate}
        headerExtra={props.headerExtra}
        banner={props.banner}
        actions={props.actions}
      />
      <span data-testid="kit-monaco-diff-original">{props.original}</span>
      <span data-testid="kit-monaco-diff-modified">{props.modified}</span>
    </div>
  );
}

export function loadMonaco(): Promise<never> {
  // Components in this module never invoke it; keep the export for shape.
  return Promise.resolve({} as never);
}
