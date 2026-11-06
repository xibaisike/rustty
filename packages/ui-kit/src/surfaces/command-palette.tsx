// derived from: ttyx/packages/app/src/components/palette/CommandPalette.tsx @ 15aff70
// and ttyx/packages/app/src/components/palette/palette.scss @ 15aff70
// Adaptations: the app's self-contained MVC view becomes a fully controlled
// surface (the app keeps its model/controller and binds them through these
// props). Styles move from the app's `--color-*` scss onto the kit's token
// utilities; the a11y contract (combobox + listbox with active-descendant
// tracking) and focus policy are unchanged. The "Searching…" placeholder
// comes from `useUiKitStrings()` instead of a hardcoded fragment.

import * as React from "react";

import { useUiKitStrings } from "../i18n";
import { cn } from "../lib/utils";

const LIST_ID = "command-palette-list";
const optionId = (index: number) => `command-palette-option-${index}`;

export type CommandPaletteEntryKind = "command" | "file" | "recent";

export interface CommandPaletteEntry {
  /** Stable identity within the current result list. */
  id: string;
  kind: CommandPaletteEntryKind;
  /** Display text: command title or workspace-relative file path. */
  label: string;
}

export interface CommandPaletteProps {
  /** Whether the overlay is shown; `false` renders nothing. */
  open: boolean;
  /** The current query text, owned by the caller. */
  query: string;
  entries: readonly CommandPaletteEntry[];
  /** Index of the highlighted entry, or -1 when there is none. */
  highlight: number;
  /**
   * Feedback line for the results area: usage hints, an empty-state, or an
   * error/unavailable notice. `null` while results speak for themselves.
   */
  message: string | null;
  /** A search is pending (debouncing or in flight). */
  searching: boolean;
  onQueryChange?: (query: string) => void;
  /** Dismissal without an action (Escape or an outside pointer press). */
  onDismiss?: () => void;
  /** Activate the chosen entry (pointer press, or Enter/Space on a row). */
  onActivate?: (entry: CommandPaletteEntry) => void;
  /** Enter on the input: activate the entry the highlight points at. */
  onActivateHighlighted?: () => void;
  onMoveHighlight?: (delta: number) => void;
  onSetHighlight?: (index: number) => void;
}

export function CommandPalette({
  open,
  query,
  entries,
  highlight,
  message,
  searching,
  onQueryChange,
  onDismiss,
  onActivate,
  onActivateHighlighted,
  onMoveHighlight,
  onSetHighlight,
}: CommandPaletteProps) {
  const strings = useUiKitStrings();
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  // Grab keyboard focus as the overlay opens; the input mounts with it.
  React.useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  if (!open) return null;

  const activeDescendant =
    highlight >= 0 && highlight < entries.length
      ? optionId(highlight)
      : undefined;

  const feedback = message ?? (searching ? strings.searching : null);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        event.stopPropagation();
        onDismiss?.();
        break;
      case "ArrowDown":
        event.preventDefault();
        onMoveHighlight?.(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        onMoveHighlight?.(-1);
        break;
      case "Enter":
        // Enter activates the highlighted entry exactly like a pointer click.
        event.preventDefault();
        onActivateHighlighted?.();
        break;
      default:
        break;
    }
  };

  const handleEntryPress =
    (entry: CommandPaletteEntry) => (event: React.MouseEvent) => {
      event.preventDefault();
      onActivate?.(entry);
    };

  return (
    <div
      className="fixed inset-0 z-[1000] flex items-start justify-center bg-surface-overlay/60"
      data-command-palette=""
      // Outside-pointer dismissal: any press that misses the palette box
      // closes the palette without running anything.
      onPointerDown={onDismiss}
    >
      <div
        className="oc-surface-elevated oc-window-corners oc-modal-shadow mt-[12vh] flex max-h-[70vh] w-[min(560px,92vw)] flex-col overflow-hidden border bg-surface-elevated text-surface-elevated-foreground"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        data-command-palette-box=""
        onPointerDown={(event) => event.stopPropagation()}
      >
        <input
          ref={inputRef}
          className="typography-ui-label w-full shrink-0 border-b bg-transparent px-3 py-2.5 outline-none placeholder:text-muted-foreground"
          type="text"
          role="combobox"
          aria-expanded={true}
          aria-controls={LIST_ID}
          aria-activedescendant={activeDescendant}
          aria-autocomplete="list"
          aria-label="Command palette query"
          placeholder="Type > to run a command, or a name to find files"
          value={query}
          onChange={(event) => onQueryChange?.(event.target.value)}
          onKeyDown={handleKeyDown}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {feedback !== null ? (
            <div className="typography-meta px-3 py-2.5 text-muted-foreground">
              {feedback}
            </div>
          ) : null}
          {/* Canonical combobox pattern: focus stays on the input, options
              are tracked through aria-activedescendant — they are
              programmatically focusable (tabIndex -1), never tab stops. */}
          <div
            className="p-1"
            id={LIST_ID}
            role="listbox"
            aria-label="Command palette results"
          >
            {entries.map((entry, index) => (
              <div
                key={entry.id}
                id={optionId(index)}
                role="option"
                aria-selected={index === highlight}
                tabIndex={-1}
                className={cn(
                  "typography-meta flex w-full cursor-pointer select-none items-center truncate rounded-lg px-2 py-1.5 text-foreground",
                  index === highlight && "bg-interactive-hover",
                )}
                data-entry-kind={entry.kind}
                data-highlighted={index === highlight ? "" : undefined}
                onClick={handleEntryPress(entry)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onActivate?.(entry);
                  }
                }}
                onMouseMove={() => onSetHighlight?.(index)}
              >
                {entry.label}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
