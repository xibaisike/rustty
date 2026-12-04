import {
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  FormField,
  Icon,
  Input,
} from "@ttyx/ui-kit";
import { useEffect, useRef, useState } from "react";
import { VscReplace } from "react-icons/vsc";
import { useWorkspaceSearchController } from "../../controller/WorkspaceSearchController";
import { openFile } from "../../dock/fileActions";
import type {
  ContentGroupOutcome,
  ContentGroupState,
} from "../../models/WorkspaceSearchModel";
import { useResolvedIconTheme } from "../../theme";
import { matchesFileNamePattern } from "../../utils/fileApi";
import { fileGlyphNode } from "../common/ThemeIconImage";
import { ChevronDownIcon, ChevronRightIcon, WarningIcon } from "../icons";

type Controller = ReturnType<typeof useWorkspaceSearchController>;

/**
 * Context window for a match's line preview. Long lines are sliced around
 * the match (leading/trailing "…" mark the cut) so truncation by CSS never
 * hides the matched text, however deep in the line it sits.
 */
const PREVIEW_CONTEXT_BEFORE = 60;
const PREVIEW_CONTEXT_AFTER = 100;

/** Split a match's line into pre/match/post parts for the <mark> preview. */
function highlightParts(match: {
  column: number;
  match: string;
  lineText: string;
}): { before: string; marked: string; after: string } {
  // `column` is 1-based within the line; `match.length` bounds the span.
  const start = Math.max(0, match.column - 1);
  const end = start + match.match.length;
  let before = match.lineText.slice(0, start);
  const marked = match.lineText.slice(start, end);
  let after = match.lineText.slice(end);
  if (before.length > PREVIEW_CONTEXT_BEFORE) {
    before = `…${before.slice(-PREVIEW_CONTEXT_BEFORE)}`;
  }
  if (after.length > PREVIEW_CONTEXT_AFTER) {
    after = `${after.slice(0, PREVIEW_CONTEXT_AFTER)}…`;
  }
  return { before, marked, after };
}

// The regex search's replace mode expands $1 and ${name} capture references
// server-side (design D4); the placeholder documents that syntax.
// biome-ignore lint/suspicious/noTemplateCurlyInString: the capture syntax is shown literally
const REGEX_REPLACE_PLACEHOLDER = "$1, ${name}";

/** True when the active mode carries a non-empty include or exclude filter —
 * used to open the filters disclosure with the filters already visible. */
function hasActiveFilters(controller: Controller): boolean {
  return activeFilterCount(controller) > 0;
}

function activeFilterCount(controller: Controller): number {
  const [include, exclude] =
    controller.mode === "content"
      ? [controller.contentInclude, controller.contentExclude]
      : [controller.filename.include, controller.filename.exclude];
  return [include, exclude].filter((pattern) => pattern.trim()).length;
}

function skippedNotice(skippedBinary: number, skippedLarge: number): string {
  const parts: string[] = [];
  if (skippedBinary > 0) parts.push(`${skippedBinary} binary`);
  if (skippedLarge > 0) parts.push(`${skippedLarge} oversized`);
  return parts.length === 0 ? "" : `Skipped ${parts.join(" and ")} files.`;
}

/* Notice tints follow the explorer's grammar: a hairline in the status tone
   over a faint fill of the same tone, so a notice reads as one card rather
   than loose coloured text. */
const NOTICE_BASE =
  "flex items-center gap-1.5 rounded-md border px-2 py-1.5 typography-micro";
const NOTICE_ERROR = `${NOTICE_BASE} border-[color-mix(in_srgb,var(--status-error)_24%,transparent)] bg-[color-mix(in_srgb,var(--status-error)_6%,transparent)] text-[color:var(--destructive)]`;
const NOTICE_WARNING = `${NOTICE_BASE} border-[color-mix(in_srgb,var(--status-warning)_28%,transparent)] bg-[color-mix(in_srgb,var(--status-warning)_7%,transparent)] text-muted-foreground`;

function outcomeRow(
  outcome: ContentGroupOutcome,
  refresh: Controller["refreshContentSearch"],
) {
  if (outcome.status === "replaced") {
    return (
      <div className="filesystem-search-outcome mx-2 mb-1 mt-0.5 flex items-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--status-success)_8%,transparent)] px-2 py-1 typography-micro text-muted-foreground">
        <Icon
          name="check"
          width={12}
          height={12}
          className="shrink-0 text-[color:var(--status-success)]"
        />
        Replaced {outcome.count} {outcome.count === 1 ? "match" : "matches"}.
      </div>
    );
  }
  if (outcome.status === "conflict") {
    return (
      <div className="filesystem-search-outcome mx-2 mb-1 mt-0.5 flex items-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--status-warning)_8%,transparent)] px-2 py-1 typography-micro text-muted-foreground">
        <WarningIcon
          size={12}
          className="shrink-0 text-[color:var(--status-warning)]"
        />
        File changed on disk.
        <Button
          type="button"
          size="xs"
          variant="outline"
          className="ml-auto"
          onClick={refresh}
        >
          Refresh
        </Button>
      </div>
    );
  }
  return (
    <div className="filesystem-search-outcome mx-2 mb-1 mt-0.5 flex items-center gap-1.5 rounded-md bg-[color-mix(in_srgb,var(--status-error)_6%,transparent)] px-2 py-1 typography-micro text-[color:var(--destructive)]">
      <WarningIcon size={12} className="shrink-0" /> {outcome.message}
    </div>
  );
}

function ContentGroup({
  group,
  controller,
}: {
  group: ContentGroupState;
  controller: Controller;
}) {
  // Group headers carry the active icon theme's file glyph (like the Files
  // mode rows); while the catalog is unavailable the generic sprite paints.
  const resolvedIconTheme = useResolvedIconTheme();
  const fileName = group.path.split("/").pop() ?? group.path;
  const glyph = fileGlyphNode(resolvedIconTheme, fileName) ?? (
    <Icon
      name="file-2"
      width={13}
      height={13}
      className="shrink-0 text-foreground/70"
    />
  );
  // Replace controls appear only while the review is open and the group has
  // no settled outcome; a replaced/conflicted group stays as a receipt.
  const reviewing = controller.replaceExpanded && !group.outcome;
  const selectedCount = group.selected.length;
  return (
    <div className="filesystem-search-group">
      <div className="flex items-center gap-1 px-1 pt-1">
        {reviewing && (
          <Checkbox
            checked={selectedCount > 0}
            indeterminate={
              selectedCount > 0 && selectedCount < group.matches.length
            }
            onChange={() => controller.toggleGroupSelected(group.path)}
            ariaLabel={`Select matches in ${group.path}`}
          />
        )}
        <button
          type="button"
          aria-expanded={group.expanded}
          className="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1.5 py-1 text-left typography-ui-label text-foreground transition-colors duration-150 hover:bg-interactive-hover"
          onClick={() => controller.toggleGroup(group.path)}
        >
          <span className="shrink-0 text-muted-foreground">
            {group.expanded ? <ChevronDownIcon /> : <ChevronRightIcon />}
          </span>
          {glyph}
          <span className="min-w-0 flex-1 truncate" title={group.path}>
            {group.path}
          </span>
          <span className="filesystem-search-count shrink-0 rounded-full bg-[color-mix(in_srgb,var(--foreground)_6%,transparent)] px-1.5 py-px typography-micro tabular-nums text-muted-foreground">
            {group.truncated
              ? `first ${group.matches.length} of ${group.totalMatches}`
              : group.totalMatches}
          </span>
        </button>
        {reviewing && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="max-w-[45%]"
            title={`Replace in ${group.path}`}
            disabled={selectedCount === 0 || controller.replaceRunning}
            onClick={() => controller.replaceInFile(group.path)}
          >
            <span className="min-w-0 truncate">Replace in {group.path}</span>
          </Button>
        )}
      </div>
      {group.expanded &&
        (group.outcome ? (
          outcomeRow(group.outcome, controller.refreshContentSearch)
        ) : (
          /* Matches hang under the header's glyph on a quiet guide rule, so
             a file's block reads as one unit in a long list. */
          <div className="mb-0.5 ml-[15px] border-l border-[color-mix(in_srgb,var(--foreground)_8%,transparent)] pb-1 pl-1">
            {group.matches.map((match, index) => {
              const parts = highlightParts(match);
              return (
                <div
                  key={`${match.line}:${match.column}`}
                  className="flex items-center gap-1 px-1"
                >
                  {reviewing && (
                    <Checkbox
                      checked={group.selected.includes(index)}
                      onChange={() =>
                        controller.toggleMatchSelected(group.path, index)
                      }
                      ariaLabel={`Select match in ${group.path} line ${match.line}`}
                    />
                  )}
                  {/* Active state rides :active, so pointer and keyboard
                      activation both flash the selection tint (spec 10). */}
                  <button
                    type="button"
                    className="filesystem-search-result flex min-w-0 flex-1 items-baseline gap-2 rounded-md px-1.5 py-0.5 text-left typography-ui-label text-foreground transition-colors duration-150 hover:bg-interactive-hover active:bg-interactive-selection active:text-interactive-selection-foreground"
                    onClick={() =>
                      openFile(group.path, {
                        reveal: { line: match.line, column: match.column },
                      })
                    }
                  >
                    <span className="w-7 shrink-0 text-right font-mono typography-micro tabular-nums text-muted-foreground">
                      {match.line}
                    </span>
                    <span className="min-w-0 flex-1 truncate font-mono text-xs">
                      {parts.before}
                      {/* The highlight must be unmistakable at a glance:
                          the brand primary at half strength, not the 17%
                          selection tint used for row selection. */}
                      <mark className="rounded-[2px] bg-[color:var(--primary-muted)] text-foreground">
                        {parts.marked}
                      </mark>
                      {parts.after}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
}

// Compact search-option toggles (spec 2), inline in the query field's action
// slot: the familiar VS Code glyphs, a tooltip and accessible name each, and
// the chip variant's fill as the unmissable selected state. Click handlers
// bind the controller action so the flags re-query immediately.
function searchOptionToggles(controller: Controller) {
  return [
    {
      key: "matchCase",
      glyph: "Aa",
      label: "Match case",
      pressed: controller.matchCase,
      onClick: controller.toggleMatchCase,
    },
    {
      key: "wholeWord",
      glyph: "ab",
      label: "Whole word",
      pressed: controller.wholeWord,
      onClick: controller.toggleWholeWord,
    },
    {
      key: "regex",
      glyph: ".*",
      label: "Regular expression",
      pressed: controller.regex,
      onClick: controller.toggleRegex,
    },
  ];
}

/** The disclosure chevron turns with the panel's open state. */
const DISCLOSURE_TRIGGER =
  "justify-start gap-1 rounded-md px-1 py-1 typography-micro text-muted-foreground transition-colors duration-150 hover:text-foreground aria-expanded:text-foreground [&_svg]:transition-transform [&_svg]:duration-150 [&[aria-expanded=true]_svg]:rotate-90";

function ContentBody({ controller }: { controller: Controller }) {
  const query = controller.contentQuery.trim();
  const filters = [
    controller.contentInclude.trim() &&
      `include "${controller.contentInclude.trim()}"`,
    controller.contentExclude.trim() &&
      `exclude "${controller.contentExclude.trim()}"`,
  ]
    .filter(Boolean)
    .join(", ");
  const skipped = skippedNotice(
    controller.skippedBinary,
    controller.skippedLarge,
  );
  const partial =
    controller.contentStatus === "ready" &&
    (!controller.contentComplete ||
      controller.skippedBinary > 0 ||
      controller.skippedLarge > 0);
  // Result summary (spec 4): match and file counts above the list, plus the
  // still-loading signal while a further page is in flight.
  const totalMatches = controller.contentGroups.reduce(
    (count, group) => count + group.totalMatches,
    0,
  );
  return (
    <>
      {controller.contentStatus === "idle" && (
        <div className="filesystem-search-idle flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-10 text-center typography-micro text-muted-foreground">
          <Icon
            name="search"
            width={22}
            height={22}
            className="text-muted-foreground/50"
          />
          Type a query to search file contents.
        </div>
      )}
      {controller.contentStatus === "running" && (
        <div className="filesystem-search-running m-2 flex items-center gap-1.5 typography-micro text-muted-foreground">
          <Icon
            name="loader"
            width={13}
            height={13}
            className="animate-spin motion-reduce:animate-none"
          />
          Searching…
        </div>
      )}
      {controller.contentStatus === "unavailable" && (
        <div className={`filesystem-search-unavailable m-2 ${NOTICE_WARNING}`}>
          <WarningIcon
            size={14}
            className="shrink-0 text-[color:var(--status-warning)]"
          />
          Content search is unavailable.
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="ml-auto"
            onClick={controller.refreshContentSearch}
          >
            Retry
          </Button>
        </div>
      )}
      {controller.contentStatus === "ready" &&
        controller.contentGroups.length === 0 && (
          <div className="filesystem-search-empty m-2 typography-micro text-muted-foreground">
            <div>No results for "{query}".</div>
            {filters && <div>Filters: {filters}.</div>}
          </div>
        )}
      {controller.contentStatus === "ready" &&
        controller.contentGroups.length > 0 && (
          <div className="filesystem-search-summary mx-3 mb-0.5 mt-2 typography-micro text-muted-foreground">
            {totalMatches} {totalMatches === 1 ? "result" : "results"} in{" "}
            {controller.contentGroups.length}{" "}
            {controller.contentGroups.length === 1 ? "file" : "files"}
            {controller.contentLoadingMore && " · Loading more results…"}
          </div>
        )}
      {partial && (
        <div className={`filesystem-partial m-2 ${NOTICE_WARNING}`}>
          <WarningIcon
            size={14}
            className="shrink-0 text-[color:var(--status-warning)]"
          />
          <div>
            <div>Results may be partial; refine your query.</div>
            {skipped && <div>{skipped}</div>}
          </div>
        </div>
      )}
      {controller.contentGroups.length > 0 && (
        <div className="filesystem-list min-h-0 flex-1 overflow-y-auto px-1 pb-1">
          {controller.contentGroups.map((group) => (
            <ContentGroup
              key={group.path}
              group={group}
              controller={controller}
            />
          ))}
        </div>
      )}
      {controller.contentNextCursor &&
        controller.contentStatus !== "unavailable" && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="filesystem-load-more m-2 self-start"
            disabled={controller.contentLoadingMore}
            onClick={controller.loadMoreContent}
          >
            Load more
          </Button>
        )}
    </>
  );
}

function FilenameBody({ controller }: { controller: Controller }) {
  // Themed result-row icons (register-builtin-theme-catalog, D8/D10): the
  // active catalog icon theme's file glyph replaces the kit's generic file
  // glyph; while the catalog is unavailable the generic sprite glyph paints.
  const resolvedIconTheme = useResolvedIconTheme();
  const filename = controller.filename;
  // Include/exclude stay client-side filters (substring without * or ?,
  // whole-basename wildcard with them) — the received page never re-queries.
  const visible = filename.results.filter(
    (file) =>
      (!filename.include ||
        matchesFileNamePattern(file.path, filename.include)) &&
      (!filename.exclude ||
        !matchesFileNamePattern(file.path, filename.exclude)),
  );
  const name = filename.name.trim();
  return (
    <>
      {!name && filename.results.length === 0 && !filename.error && (
        <div className="filesystem-search-idle flex flex-1 flex-col items-center justify-center gap-2 px-6 pb-10 text-center typography-micro text-muted-foreground">
          <Icon
            name="search"
            width={22}
            height={22}
            className="text-muted-foreground/50"
          />
          Type a query to find files by name.
        </div>
      )}
      {filename.running && (
        <div className="filesystem-search-running m-2 flex items-center gap-1.5 typography-micro text-muted-foreground">
          <Icon
            name="loader"
            width={13}
            height={13}
            className="animate-spin motion-reduce:animate-none"
          />
          Searching…
        </div>
      )}
      {filename.error && (
        <div className={`filesystem-error m-2 ${NOTICE_ERROR}`}>
          <WarningIcon size={14} className="shrink-0" /> {filename.error}
          <Button
            type="button"
            size="xs"
            variant="outline"
            className="ml-auto"
            onClick={controller.refreshFilenameSearch}
          >
            Retry
          </Button>
        </div>
      )}
      {filename.partial && (
        <div className={`filesystem-partial m-2 ${NOTICE_WARNING}`}>
          <WarningIcon
            size={14}
            className="shrink-0 text-[color:var(--status-warning)]"
          />
          Results may be partial; refine your query.
        </div>
      )}
      {!filename.running &&
        !filename.error &&
        name &&
        filename.results.length === 0 && (
          <div className="filesystem-search-empty m-2 typography-micro text-muted-foreground">
            No files found for "{name}".
          </div>
        )}
      {!filename.running &&
        !filename.error &&
        name &&
        filename.results.length > 0 &&
        visible.length === 0 && (
          <div className="filesystem-search-empty m-2 typography-micro text-muted-foreground">
            No files match the current filters.
          </div>
        )}
      {!filename.error && visible.length > 0 && (
        <div className="filesystem-search-summary mx-3 mb-0.5 mt-2 typography-micro text-muted-foreground">
          {visible.length} {visible.length === 1 ? "file" : "files"}
        </div>
      )}
      {visible.length > 0 && (
        <div className="filesystem-list min-h-0 flex-1 overflow-y-auto px-1 pb-1">
          {visible.map((file) => {
            const glyph = fileGlyphNode(resolvedIconTheme, file.name) ?? (
              <Icon
                name="file-2"
                width={13}
                height={13}
                className="shrink-0 text-foreground/70"
              />
            );
            return (
              <button
                type="button"
                className="filesystem-search-result flex w-full items-center gap-1.5 rounded-md px-2 py-1 text-left typography-ui-label text-foreground transition-colors duration-150 hover:bg-interactive-hover active:bg-interactive-selection active:text-interactive-selection-foreground"
                key={file.path}
                onClick={() => openFile(file.path)}
              >
                {glyph}
                <span className="min-w-0 flex-1 truncate" title={file.path}>
                  {file.path}
                </span>
              </button>
            );
          })}
        </div>
      )}
      {filename.nextCursor && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="filesystem-load-more m-2 self-start"
          onClick={controller.loadMoreFilename}
        >
          Load more
        </Button>
      )}
    </>
  );
}

export function FileSearchPanel() {
  const controller = useWorkspaceSearchController();
  const queryInputRef = useRef<HTMLInputElement>(null);
  const { mode, focusRequested, clearFocusRequest } = controller;
  const filename = controller.filename;
  const query = mode === "content" ? controller.contentQuery : filename.name;

  // The include/exclude pair lives behind a disclosure so the common flow
  // stays uncluttered; it opens by itself when the mode already carries
  // filters, so an active filter can never hide behind the chevron.
  const [filtersExpanded, setFiltersExpanded] = useState(() =>
    hasActiveFilters(controller),
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: mode switching re-derives the disclosure from the incoming mode's filters
  useEffect(() => {
    setFiltersExpanded(hasActiveFilters(controller));
  }, [mode]);

  // Focus handoff (design D5/D6): the search.focus chord and the folder-scope
  // intent set the model's focus-request flag; the mounted panel focuses its
  // query field and clears it. Deferred one macrotask: the request rides
  // along with surface activation, and a focus() fired while the panel is
  // still the hidden zone surface does not stick — by the timeout the
  // activation render has made it visible.
  useEffect(() => {
    if (!focusRequested) return;
    const timer = window.setTimeout(() => {
      const input = queryInputRef.current;
      // Focus with any existing query selected, so typing replaces it and
      // Enter re-runs it — spec 8.
      input?.focus();
      input?.select();
      // Clear the flag only after the focus landed: clearing it synchronously
      // would re-publish, and this effect's cleanup would cancel the timer
      // before it ever fired.
      clearFocusRequest();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focusRequested, clearFocusRequest]);

  // Reviewed-replace selection accounting (spec 3): the count is shown before
  // the actions so the scope of a replace is explicit.
  const replaceableGroups = controller.contentGroups.filter(
    (group) => !group.outcome,
  );
  const selectedMatches = replaceableGroups.reduce(
    (count, group) => count + group.selected.length,
    0,
  );
  const totalReviewMatches = replaceableGroups.reduce(
    (count, group) => count + group.matches.length,
    0,
  );
  const filterCount = activeFilterCount(controller);

  return (
    <div className="filesystem-panel filesystem-search-panel flex h-full min-h-0 w-full flex-col overflow-hidden text-foreground">
      <div className="filesystem-search-fields flex flex-col gap-2 border-b p-2">
        {/* fieldset+legend: button groups without a heading (biome's
            semantic-elements rule); visually the legend is absent. */}
        <fieldset
          aria-label="Search mode"
          className="oc-recessed flex items-center gap-0.5 rounded-md border-none bg-[color-mix(in_srgb,var(--foreground)_4%,transparent)] p-0.5"
        >
          {/* Two pressed chips in a recessed track, not a tablist: the mode
              chooses between two searches over one query field, and the chips
              report their state with aria-pressed — the same grammar the
              query's option toggles use. The state comes from the controller,
              so a mode change from outside the panel (the folder-scope
              intent, the command palette) shows up here too. */}
          <Button
            type="button"
            size="xs"
            variant="chip"
            className="flex-1"
            aria-pressed={mode === "content"}
            aria-label="Text"
            title="Text"
            onClick={() => controller.setMode("content")}
          >
            Text
          </Button>
          <Button
            type="button"
            size="xs"
            variant="chip"
            className="flex-1"
            aria-pressed={mode === "filename"}
            aria-label="Files"
            title="Files"
            onClick={() => controller.setMode("filename")}
          >
            Files
          </Button>
        </fieldset>
        <Input
          ref={queryInputRef}
          aria-label={
            mode === "content" ? "Search workspace" : "Search workspace files"
          }
          placeholder={
            mode === "content"
              ? "Search file contents"
              : "Search file names and paths"
          }
          value={query}
          onChange={(e) =>
            mode === "content"
              ? controller.setContentQuery(e.target.value)
              : controller.setFilenameName(e.target.value)
          }
          actions={
            <>
              {mode === "content" && (
                <fieldset
                  aria-label="Search options"
                  className="flex items-center gap-0.5 border-none"
                >
                  {searchOptionToggles(controller).map((toggle) => (
                    <Button
                      key={toggle.key}
                      type="button"
                      size="xs"
                      variant="chip"
                      className="size-6 px-0 font-mono"
                      aria-pressed={toggle.pressed}
                      aria-label={toggle.label}
                      title={toggle.label}
                      onClick={toggle.onClick}
                    >
                      <span aria-hidden="true">{toggle.glyph}</span>
                    </Button>
                  ))}
                </fieldset>
              )}
              {mode === "content" && (
                <span
                  aria-hidden="true"
                  className="mx-0.5 h-4 w-px shrink-0 bg-border"
                />
              )}
              <Button
                type="button"
                size="xs"
                variant="ghost"
                className="size-6 px-0"
                aria-label="Clear search"
                title="Clear search"
                disabled={!query}
                onClick={() =>
                  mode === "content"
                    ? controller.setContentQuery("")
                    : controller.setFilenameName("")
                }
              >
                <Icon name="close" width={11} height={11} />
              </Button>
            </>
          }
        />
        {mode === "content" &&
          controller.contentStatus === "error" &&
          controller.contentError && (
            <div className={`filesystem-error ${NOTICE_ERROR}`}>
              <WarningIcon size={14} className="shrink-0" />
              {controller.contentError}
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="ml-auto"
                onClick={controller.refreshContentSearch}
              >
                Retry
              </Button>
            </div>
          )}
        {mode === "content" && (
          /* The review's open state lives in the model: a new search closes
             it, and the per-group replace controls key off it. */
          <Collapsible
            open={controller.replaceExpanded}
            onOpenChange={controller.setReplaceExpanded}
          >
            <CollapsibleTrigger size="xs" className={DISCLOSURE_TRIGGER}>
              <ChevronRightIcon />
              Replace
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-1.5 pb-0.5 pl-5 pt-1">
              <Input
                inputSize="compact"
                aria-label="With"
                value={controller.replaceText}
                placeholder={
                  controller.regex ? REGEX_REPLACE_PLACEHOLDER : "Replace text"
                }
                onChange={(e) => controller.setReplaceText(e.target.value)}
              />
              <div className="flex items-center gap-1.5">
                <span className="typography-micro text-muted-foreground">
                  {selectedMatches} of {totalReviewMatches}{" "}
                  {totalReviewMatches === 1 ? "match" : "matches"} selected
                </span>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  className="ml-auto"
                  aria-label="Replace all"
                  title="Replace all"
                  disabled={controller.replaceRunning || selectedMatches === 0}
                  onClick={controller.replaceAll}
                >
                  <VscReplace />
                  Replace all
                </Button>
              </div>
            </CollapsibleContent>
          </Collapsible>
        )}
        {mode === "filename" && (
          <FormField
            label="Folder"
            className="flex-col gap-1"
            labelClassName="shrink-0 typography-micro text-muted-foreground"
          >
            <Input
              inputSize="compact"
              className="min-w-0 flex-1"
              value={filename.scope}
              onChange={(e) => controller.setFilenameScope(e.target.value)}
              placeholder="workspace root"
            />
          </FormField>
        )}
        <Collapsible open={filtersExpanded} onOpenChange={setFiltersExpanded}>
          <CollapsibleTrigger size="xs" className={DISCLOSURE_TRIGGER}>
            <ChevronRightIcon />
            Filters
            {filterCount > 0 && (
              <span
                aria-hidden="true"
                className="rounded-full bg-interactive-selection px-1.5 typography-micro tabular-nums text-interactive-selection-foreground"
              >
                {filterCount}
              </span>
            )}
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-1.5 pb-0.5 pl-5 pt-1">
            <FormField
              label="Files to include"
              className="flex-col gap-1"
              labelClassName="shrink-0 typography-micro text-muted-foreground"
            >
              <Input
                inputSize="compact"
                className="min-w-0 flex-1"
                placeholder="e.g. src/**, *.ts"
                value={
                  mode === "content"
                    ? controller.contentInclude
                    : filename.include
                }
                onChange={(e) =>
                  mode === "content"
                    ? controller.setContentInclude(e.target.value)
                    : controller.setFilenameInclude(e.target.value)
                }
              />
            </FormField>
            <FormField
              label="Files to exclude"
              className="flex-col gap-1"
              labelClassName="shrink-0 typography-micro text-muted-foreground"
            >
              <Input
                inputSize="compact"
                className="min-w-0 flex-1"
                placeholder="e.g. node_modules, dist"
                value={
                  mode === "content"
                    ? controller.contentExclude
                    : filename.exclude
                }
                onChange={(e) =>
                  mode === "content"
                    ? controller.setContentExclude(e.target.value)
                    : controller.setFilenameExclude(e.target.value)
                }
              />
            </FormField>
          </CollapsibleContent>
        </Collapsible>
      </div>
      {mode === "content" ? (
        <ContentBody controller={controller} />
      ) : (
        <FilenameBody controller={controller} />
      )}
    </div>
  );
}
