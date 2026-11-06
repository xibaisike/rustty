import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Button, Icon, Input } from "@ttyx/ui-kit";
import type { FindBarState, FindOptions } from "./xterm/searchController";

interface Props {
  state: FindBarState;
  onQueryChange: (query: string, options: FindOptions) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

/** Toggle button for the Aa / Ab / .* option switches. */
function OptionToggle({
  label,
  title,
  pressed,
  onClick,
}: {
  label: string;
  title: string;
  pressed: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-pressed={pressed}
      title={title}
      onClick={onClick}
      className={`size-7 text-xs font-medium${
        pressed ? " bg-interactive-selection text-interactive-selection-foreground" : ""
      }`}
    >
      {label}
    </Button>
  );
}

/**
 * Find-in-history bar: search input with match options, result counter, and
 * previous/next navigation. Rendered as an overlay inside the terminal
 * container; owns no search state itself — the xterm-side SearchController
 * drives everything through `state` and the callbacks.
 */
export function FindBar({ state, onQueryChange, onNext, onPrev, onClose }: Props) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<FindOptions>({
    caseSensitive: false,
    wholeWord: false,
    regex: false,
  });
  const inputRef = useRef<HTMLInputElement>(null);

  // Ctrl+F opens (or re-focuses) the bar: focus+select on each open request.
  useEffect(() => {
    if (state.open) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [state.open, state.focusRequest]);

  const updateQuery = useCallback(
    (value: string) => {
      setQuery(value);
      onQueryChange(value, options);
    },
    [onQueryChange, options],
  );

  const toggleOption = useCallback(
    (key: keyof FindOptions) => {
      setOptions((current) => {
        const next = { ...current, [key]: !current[key] };
        onQueryChange(query, next);
        return next;
      });
    },
    [onQueryChange, query],
  );

  const onInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Propagation stops here so terminal keybind chords (Ctrl+F, Escape)
    // never double-fire while typing in the find input.
    event.stopPropagation();
    if (event.key === "Enter") {
      event.preventDefault();
      if (event.shiftKey) onPrev();
      else onNext();
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose();
    }
  };

  if (!state.open) return null;

  const hasResults = state.total > 0 || state.searching;
  const counter = state.error
    ? null
    : state.searching
      ? "…"
      : state.total === 0
        ? "No results"
        : `${state.activeIndex + 1}/${state.total}${state.truncated ? "+" : ""}`;

  return (
    <div
      className="absolute right-3 top-1 z-30 flex items-center gap-1 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-md"
      role="search"
      aria-label="Find in session history"
    >
      <Input
        ref={inputRef}
        inputSize="compact"
        value={query}
        onChange={(event) => updateQuery(event.target.value)}
        onKeyDown={onInputKeyDown}
        placeholder="Find in history"
        className="w-52 text-sm"
        aria-invalid={state.error === "invalid-regex"}
      />
      <span
        className={`min-w-14 whitespace-nowrap px-1 text-center text-xs ${
          state.error ? "text-destructive" : "text-muted-foreground"
        }`}
      >
        {state.error === "invalid-regex"
          ? "Invalid pattern"
          : state.error === "unavailable"
            ? "Unavailable"
            : counter}
      </span>
      <OptionToggle
        label="Aa"
        title="Match case"
        pressed={options.caseSensitive}
        onClick={() => toggleOption("caseSensitive")}
      />
      <OptionToggle
        label="Ab"
        title="Match whole word"
        pressed={options.wholeWord}
        onClick={() => toggleOption("wholeWord")}
      />
      <OptionToggle
        label=".*"
        title="Use regular expression"
        pressed={options.regex}
        onClick={() => toggleOption("regex")}
      />
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title="Previous match (Shift+Enter)"
        disabled={!hasResults}
        onClick={onPrev}
        className="size-7 -scale-y-100"
      >
        <Icon name="arrow-down-s" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title="Next match (Enter)"
        disabled={!hasResults}
        onClick={onNext}
        className="size-7"
      >
        <Icon name="arrow-down-s" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        title="Close (Escape)"
        onClick={onClose}
        className="size-7"
      >
        <Icon name="close" />
      </Button>
    </div>
  );
}
