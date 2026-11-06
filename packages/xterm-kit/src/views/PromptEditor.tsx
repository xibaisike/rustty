/**
 * PromptEditor — the chat cell's prompt field (UIUX.md §2.3) and the host of
 * the inline `@`-mention menu (§5.10).
 *
 * The editor owns the prompt text only: value + change come from the
 * controller (one source of truth, house MVC). The mention menu, the
 * identity-bearing `@<label>` tokens and the two-way mirror with the footer
 * chips live here because they are a property of the TEXT, not of a separate
 * reference store — the token inserts into the text and registers the target
 * cell's ID on `cell.refs`; the footer chips (RefsPicker) are the same tokens
 * resolved back to identities.
 *
 * Files: when the host injects a `WorkspaceFilePort`, the same menu also
 * lists the workspace tree above the cells, with a search field at the top.
 * Directories are loaded lazily and expand inline; accepting a file inserts
 * its `@<path>` token (no cell ref — it is not a notebook cell).
 *
 * The menu is INLINE: absolutely positioned under the editor inside this
 * wrapper, never a modal or popover, and it never takes focus from the
 * textarea (pointer rows cancel mousedown). Trigger matching, query state,
 * insertion, and pruning live in the mention model.
 */
import { Icon, Textarea } from "@ttyx/ui-kit";
import * as React from "react";

import { resolveRefOutput } from "../controllers/NotebookController";
import {
  useNotebook,
  useWorkspaceFiles,
} from "../controllers/NotebookProvider";
import { useMentionController } from "../controllers/useMentionController";
import {
  cellKindLabel,
  filterMentionCandidates,
  insertMentionToken,
  type MentionCandidate,
  type MentionFileRow,
  pruneRefs,
  snapshotOf,
} from "../models/Mention";
import type { AgentCellState, CellState } from "../models/NotebookModel";
import { isRunOutputCell } from "../models/NotebookModel";
import type { WorkspaceEntry } from "../workspace/fileTree";
import { refCandidateLabel } from "./RefsPicker";

export interface PromptEditorProps {
  /** The AGENT cell whose prompt this edits. */
  cellId: string;
  /** Expanded cells never shrink below this (~8 rows, UIUX.md §2.2). */
  minRows?: number;
  /**
   * Focus the textarea on mount (AgentCell's preview→editor swap: the user
   * just activated the preview, so the caret belongs in the field). Never
   * set for an editor that mounts as part of the initial page render.
   */
  focusOnMount?: boolean;
}

const MIN_ROWS_FLOOR = 8;
const MAX_ROWS = 14;

interface Candidate extends MentionCandidate {
  kind: CellState["kind"];
}

type MentionRow = MentionFileRow | { type: "cell"; candidate: Candidate };

/** `chat` / `text` / `terminal` availability strings shared by every row. */
const AVAILABILITY = {
  ready: "has output",
  missing: "no output yet",
} as const;

export function PromptEditor({
  cellId,
  minRows = MIN_ROWS_FLOOR,
  focusOnMount = false,
}: PromptEditorProps) {
  const api = useNotebook();
  const workspace = useWorkspaceFiles();
  const cell = api.cells[cellId];

  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  const wrapperRef = React.useRef<HTMLDivElement>(null);
  const pendingCaretRef = React.useRef<number | null>(null);
  const blurTimerRef = React.useRef<number | null>(null);
  const {
    query: mention,
    activeIndex,
    sync: syncMention,
    setQuery: setMentionState,
    close: closeMention,
    dismiss: dismissMention,
    setActiveIndex,
    moveActiveIndex,
    fileRows,
    workspaceError,
    configureWorkspace,
    loadDirectory,
    toggleDirectory,
  } = useMentionController();

  const state = snapshotOf(api);
  // The tree follows the CELL's effective workspace (per-cell override or the
  // notebook default), and its root reloads when either changes.
  const effectiveCwd =
    cell !== undefined && cell.kind === "agent"
      ? (cell.cwd ?? state.config.cwd)
      : state.config.cwd;
  const candidates = React.useMemo<Candidate[]>(
    () =>
      api.cellIds
        // Every other DOCUMENT cell, all kinds, in document order. Run-output
        // markdown cells are hidden from the flow and never referencable.
        .filter((id) => id !== cellId && !isRunOutputCell(api.cells[id]))
        .flatMap((id) => {
          const target = api.cells[id];
          return target === undefined
            ? []
            : [{ id, label: refCandidateLabel(target), kind: target.kind }];
        }),
    [api.cellIds, api.cells, cellId],
  );
  const matches = React.useMemo(
    () => filterMentionCandidates(mention?.query ?? "", candidates),
    [candidates, mention?.query],
  );
  const listboxId = `xk-mention-${cellId}`;
  const optionId = (index: number): string => `${listboxId}-option-${index}`;

  // A different host port or notebook workspace invalidates the tree.
  React.useEffect(() => {
    configureWorkspace(workspace, effectiveCwd);
  }, [workspace, effectiveCwd, configureWorkspace]);

  // Load the workspace root the first time the menu opens.
  const menuOpen = mention !== null;
  React.useEffect(() => {
    if (!menuOpen || workspace === undefined) return;
    loadDirectory("");
  }, [menuOpen, workspace, effectiveCwd, loadDirectory]);

  const rows = React.useMemo<MentionRow[]>(
    () => [
      ...fileRows,
      ...matches.map((candidate) => ({ type: "cell" as const, candidate })),
    ],
    [fileRows, matches],
  );
  const highlighted =
    rows.length === 0 ? -1 : Math.min(activeIndex, rows.length - 1);

  // Keep the highlighted row visible as ↑/↓ walk a long list.
  React.useEffect(() => {
    if (mention === null || highlighted < 0) return;
    const row = wrapperRef.current?.querySelector<HTMLElement>(
      `[data-mention-index="${highlighted}"]`,
    );
    row?.scrollIntoView?.({ block: "nearest" });
  }, [mention, highlighted, rows.length]);

  // Accepting a token schedules the caret: the controlled value re-renders
  // after the model write, so the caret is applied in the layout phase.
  useLayoutEffectAfterPrompt(
    cell?.kind === "agent" ? cell.prompt : "",
    pendingCaretRef,
    textareaRef,
  );

  React.useEffect(
    () => () => {
      if (blurTimerRef.current !== null)
        window.clearTimeout(blurTimerRef.current);
    },
    [],
  );

  // Preview→editor swap: the user just activated the preview, so the caret
  // belongs in the field — at the END of the text (the common "continue
  // writing" case). Mount-only: later re-renders never move the caret.
  React.useEffect(() => {
    if (!focusOnMount) return;
    const textarea = textareaRef.current;
    if (textarea === null) return;
    textarea.focus();
    const end = textarea.value.length;
    textarea.setSelectionRange(end, end);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!cell || cell.kind !== "agent") return null;
  const agent = cell as AgentCellState;
  const refs = agent.refs;

  const lineCount =
    agent.prompt.length === 0 ? 1 : agent.prompt.split("\n").length;
  const rows_ = Math.min(
    MAX_ROWS,
    Math.max(MIN_ROWS_FLOOR, minRows, lineCount + 1),
  );

  /** Accept a cell row: insert `@<label> ` at the query, register its id. */
  const accept = (targetId: string): void => {
    const textarea = textareaRef.current;
    const target = api.cells[targetId];
    if (!textarea || target === undefined) {
      closeMention();
      return;
    }
    const caret =
      mention !== null && document.activeElement !== textarea
        ? mention.end
        : (textarea.selectionStart ?? agent.prompt.length);
    const { text, caret: nextCaret } = insertMentionToken(
      agent.prompt,
      caret,
      refCandidateLabel(target),
    );
    pendingCaretRef.current = nextCaret;
    textarea.focus();
    api.setCellPrompt(cellId, text);
    if (!refs.includes(targetId)) api.setCellRefs(cellId, [...refs, targetId]);
    // The text now ends with `@label ` and the caret sits after it: any live
    // query is gone, so the menu closes and focus stays in the editor.
    closeMention();
  };

  /** Accept a file row: insert its relative path as a plain `@token`. */
  const acceptFile = (entry: WorkspaceEntry): void => {
    const textarea = textareaRef.current;
    if (textarea === null) {
      closeMention();
      return;
    }
    const caret =
      mention !== null && document.activeElement !== textarea
        ? mention.end
        : (textarea.selectionStart ?? agent.prompt.length);
    const { text, caret: nextCaret } = insertMentionToken(
      agent.prompt,
      caret,
      entry.path,
    );
    pendingCaretRef.current = nextCaret;
    textarea.focus();
    api.setCellPrompt(cellId, text);
    closeMention();
  };

  const activateRow = (row: MentionRow | undefined): void => {
    if (row === undefined) return;
    if (row.type === "cell") accept(row.candidate.id);
    else if (row.entry.kind === "directory") toggleDirectory(row.entry);
    else acceptFile(row.entry);
  };

  const handleChange = (
    event: React.ChangeEvent<HTMLTextAreaElement>,
  ): void => {
    const nextValue = event.target.value;
    const caret = event.target.selectionStart ?? nextValue.length;
    // Two-way mirror: a token edited out of the text drops its ref. A ref to a
    // deleted cell has no verifiable label and survives until removed.
    const pruned = pruneRefs(nextValue, refs, (refId) => {
      const target = api.cells[refId];
      return target === undefined ? undefined : refCandidateLabel(target);
    });
    if (pruned.length !== refs.length) api.setCellRefs(cellId, pruned);
    api.setCellPrompt(cellId, nextValue);
    syncMention(nextValue, caret);
  };

  const handleCaretMove = (): void => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    syncMention(textarea.value, textarea.selectionStart ?? 0);
  };

  /** Typing in the menu's search field edits the live `@query` in the prompt. */
  const handleSearchChange = (
    event: React.ChangeEvent<HTMLInputElement>,
  ): void => {
    const query = event.target.value;
    const current = mention;
    if (current === null) return;
    const text = `${agent.prompt.slice(0, current.start)}@${query}${agent.prompt.slice(current.end)}`;
    const caret = current.start + 1 + query.length;
    api.setCellPrompt(cellId, text);
    setMentionState({ start: current.start, end: caret, query });
  };

  const handleMenuKey = (
    event: React.KeyboardEvent<HTMLTextAreaElement | HTMLInputElement>,
  ): void => {
    if (mention === null) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      if (rows.length === 0) return;
      event.preventDefault();
      const delta = event.key === "ArrowDown" ? 1 : -1;
      moveActiveIndex(delta, rows.length);
      return;
    }
    if (event.key === "Enter" || event.key === "Tab") {
      if (event.shiftKey || rows.length === 0) return; // no match: ordinary text / focus move
      event.preventDefault();
      activateRow(rows[highlighted]);
      return;
    }
    if (event.key === "Escape") {
      // Keep the typed `@` — Esc only dismisses the list (§5.10).
      event.preventDefault();
      event.stopPropagation();
      dismissMention();
      if (document.activeElement !== textareaRef.current) {
        textareaRef.current?.focus();
      }
    }
  };

  const handleBlur = (): void => {
    if (blurTimerRef.current !== null)
      window.clearTimeout(blurTimerRef.current);
    blurTimerRef.current = window.setTimeout(() => {
      blurTimerRef.current = null;
      const wrapper = wrapperRef.current;
      if (wrapper !== null && wrapper.contains(document.activeElement)) return;
      closeMention();
    }, 0);
  };

  const inertLabel =
    workspace !== undefined && workspaceError !== undefined
      ? `workspace files unavailable: ${workspaceError}`
      : candidates.length === 0
        ? "no other cells"
        : "no matching cells";

  return (
    <div
      className="xk-prompt-editor-wrap relative min-w-0"
      data-cell-id={cellId}
      ref={wrapperRef}
    >
      <div className="xk-prompt-editor-field border border-[var(--xk-border)] rounded-[var(--xk-radius-sm)]">
        <Textarea
          simple
          fillContainer
          ref={textareaRef}
          className="xk-prompt-editor w-full text-(length:--xk-text-markdown) leading-[1.65]"
          aria-label={`prompt ${cellId}`}
          placeholder="Ask the agent… (@ to reference a file or another cell)"
          value={agent.prompt}
          rows={rows_}
          aria-expanded={menuOpen}
          aria-controls={menuOpen ? listboxId : undefined}
          aria-activedescendant={
            menuOpen && highlighted >= 0 ? optionId(highlighted) : undefined
          }
          onChange={handleChange}
          onKeyDown={handleMenuKey}
          onKeyUp={handleCaretMove}
          onClick={handleCaretMove}
          onSelect={handleCaretMove}
          onBlur={handleBlur}
        />
      </div>
      {menuOpen ? (
        <div className="xk-mention-popover">
          <div className="xk-mention-search">
            <Icon name="search" width={14} height={14} aria-hidden />
            <input
              className="xk-mention-search-input"
              type="text"
              aria-label={
                workspace !== undefined
                  ? "search files and cells"
                  : "search cells"
              }
              placeholder={
                workspace !== undefined
                  ? "Search files and folders"
                  : "Search cells"
              }
              value={mention?.query ?? ""}
              onChange={handleSearchChange}
              onKeyDown={handleMenuKey}
              onBlur={handleBlur}
            />
          </div>
          <ul
            className="xk-mention-menu"
            id={listboxId}
            role="listbox"
            aria-label={`files and cells to reference from ${cellId}`}
          >
            {rows.length === 0 ? (
              <li
                className="xk-mention-option xk-mention-option--inert"
                role="option"
                aria-selected={false}
                aria-disabled
                // Inert, but it must not steal focus: the caret stays in the editor.
                onMouseDown={(event) => event.preventDefault()}
              >
                <span className="xk-mention-label">{inertLabel}</span>
              </li>
            ) : (
              rows.map((row, index) => {
                if (row.type === "file") {
                  const isDirectory = row.entry.kind === "directory";
                  return (
                    <li
                      key={`file:${row.entry.path}`}
                      id={optionId(index)}
                      className="xk-mention-option"
                      role="option"
                      aria-selected={index === highlighted}
                      aria-expanded={isDirectory ? row.expanded : undefined}
                      data-kind={row.entry.kind}
                      data-mention-index={index}
                      style={{ paddingLeft: 8 + row.depth * 16 }}
                      onMouseDown={(event) => event.preventDefault()}
                      onMouseEnter={() => setActiveIndex(index)}
                      onClick={() =>
                        isDirectory
                          ? toggleDirectory(row.entry)
                          : acceptFile(row.entry)
                      }
                    >
                      {isDirectory ? (
                        <Icon
                          name={row.expanded ? "folder-open" : "folder-2"}
                          width={14}
                          height={14}
                          aria-hidden
                        />
                      ) : (
                        <Icon
                          name="file-2"
                          width={14}
                          height={14}
                          aria-hidden
                        />
                      )}
                      <span className="xk-mention-label">
                        {isDirectory ? row.entry.name : `@${row.entry.path}`}
                      </span>
                      <span className="xk-mention-kind">
                        {isDirectory
                          ? row.loading
                            ? "loading…"
                            : "folder"
                          : "file"}
                      </span>
                    </li>
                  );
                }
                const ready =
                  resolveRefOutput(state, row.candidate.id) !== undefined;
                return (
                  <li
                    key={`cell:${row.candidate.id}`}
                    id={optionId(index)}
                    className="xk-mention-option"
                    role="option"
                    aria-selected={index === highlighted}
                    data-kind="cell"
                    data-resolved={ready ? "true" : "false"}
                    data-mention-index={index}
                    onMouseDown={(event) => event.preventDefault()}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => accept(row.candidate.id)}
                  >
                    <span className="xk-mention-label">
                      @{row.candidate.label}
                    </span>
                    <span className="xk-mention-kind">
                      {cellKindLabel(row.candidate.kind)}
                    </span>
                    <span className="xk-mention-availability">
                      {ready ? AVAILABILITY.ready : AVAILABILITY.missing}
                    </span>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Restore the caret after an accepted token. A tiny custom hook keeps the
 * hooks above unconditional: it is called before PromptEditor's early return.
 */
function useLayoutEffectAfterPrompt(
  prompt: string,
  pendingCaretRef: React.MutableRefObject<number | null>,
  textareaRef: React.RefObject<HTMLTextAreaElement | null>,
): void {
  React.useLayoutEffect(() => {
    const textarea = textareaRef.current;
    const caret = pendingCaretRef.current;
    if (textarea === null || caret === null) return;
    if (document.activeElement !== textarea) return;
    pendingCaretRef.current = null;
    textarea.setSelectionRange(caret, caret);
  }, [prompt, pendingCaretRef, textareaRef]);
}
