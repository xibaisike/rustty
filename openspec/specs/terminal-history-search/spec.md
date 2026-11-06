# terminal-history-search Specification

## Purpose
Let a user find a keyword anywhere in a session's retained terminal history from the terminal surface: query the backend-authoritative rows with case/whole-word/regex options, jump between matches with next/previous (paging unloaded rows in on demand), and see every loaded match highlighted while the find bar is open.

## Requirements

### Requirement: Find bar opening and closing

The terminal surface SHALL provide a find bar opened with Ctrl+F (Cmd+F on macOS) from the focused terminal, scoped to that terminal's session. Closing the find bar SHALL remove all search highlighting and return keyboard focus to the terminal without changing its scroll position.

#### Scenario: Keyboard opens the find bar

- **WHEN** the user presses Ctrl+F (Cmd+F on macOS) while a terminal has focus
- **THEN** a find bar appears over that terminal surface with the text input focused
- **AND** the terminal does not receive the keypress as input

#### Scenario: Escape closes and cleans up

- **WHEN** the find bar is open and the user presses Escape
- **THEN** the find bar closes, all match highlights are removed, and focus returns to the terminal at its current scroll position

#### Scenario: Find bar is per-session

- **WHEN** the user switches active terminal tabs or zones
- **THEN** each terminal surface's find bar reflects only that session's search state

### Requirement: Whole-history search execution

The system SHALL search the session's entire retained normal-buffer history and current screen on the backend, not only rows the client has loaded. A successful search SHALL return every match location (display-row, column, length) in history order and the total match count for the query.

#### Scenario: Keyword in unloaded history is found

- **WHEN** the user searches for a keyword that occurs only in history rows the client has not loaded
- **THEN** the backend returns its match location and count, and the find bar reports the result

#### Scenario: Long-running search does not block the terminal

- **WHEN** a search over the full retained history is executing
- **THEN** live output, terminal input, and history paging continue to function

#### Scenario: Empty query

- **WHEN** the query field is empty
- **THEN** no search runs and no highlights remain

### Requirement: Match options

Search SHALL support independently toggleable case-sensitive, whole-word, and regular-expression options, applied consistently across the retained history. A match position SHALL refer to visible cell columns of the display row. An invalid regular expression SHALL produce an error indication in the find bar and SHALL clear prior results without disconnecting or disturbing the session.

#### Scenario: Case-insensitive default

- **WHEN** the user searches "error" with case-sensitivity off
- **THEN** rows containing "Error", "ERROR", and "error" all yield matches

#### Scenario: Whole-word toggle

- **WHEN** whole-word is enabled and the user searches "err"
- **THEN** "error" and "inter" do not match, and a standalone "err" does

#### Scenario: Invalid regex

- **WHEN** regex mode is enabled and the user enters "(unclosed"
- **THEN** the find bar shows an invalid-pattern state, previous results and highlights are cleared, and the terminal session is unaffected

### Requirement: Next and previous navigation with match counter

While results exist, the find bar SHALL provide next and previous actions (including Enter and Shift+Enter) that move an active match, cycling through results in history order with wraparound, and SHALL display the active match position and total count (for example `3/47`). When no matches exist the counter SHALL show a zero-results state.

#### Scenario: Cycling with wraparound

- **WHEN** the user invokes next on the last match
- **THEN** the active match becomes the first match in history order and the counter updates

#### Scenario: Zero results

- **WHEN** a search completes with no matches
- **THEN** the find bar shows a no-results indication and next/previous actions have no effect

### Requirement: Jump to match pages unloaded history

Navigating to a match whose display row is not present in the client buffer SHALL request and insert the history rows covering that match through the existing on-demand history mechanism, then scroll the match into view once inserted. A jump into rows that are already loaded SHALL scroll immediately.

#### Scenario: Active match below the loaded range

- **WHEN** the user navigates to a match older than the client's oldest loaded row
- **THEN** the client requests the page covering the match, inserts it without corrupting the buffer, and scrolls the match into view

#### Scenario: History evicted since search

- **WHEN** the row of a returned match is no longer retained when the jump is attempted
- **THEN** the jump is abandoned gracefully, results are refreshed or the match dropped from the list, and the terminal remains usable

### Requirement: Highlight all loaded matches

While the find bar is open with results, every match located in the client's loaded buffer SHALL be visibly highlighted, and the active match SHALL be visually distinguishable from the others. Highlights SHALL be removed when the query changes, results are replaced, or the bar closes.

#### Scenario: Multiple matches visible

- **WHEN** a search returns matches and several of them are in loaded rows
- **THEN** all loaded matches are highlighted and only the active match carries the emphasized style

#### Scenario: Live output during an open search

- **WHEN** new output arrives on the current screen while the find bar stays open
- **THEN** existing highlights and the active match remain correct and terminal input is unaffected

### Requirement: Generation-consistent search results

Search requests and results SHALL be associated with the session's history generation. When the generation is invalidated (for example resize reflow or reset), the client SHALL discard stale results and highlights and, if the find bar remains open, re-run the current query against the new generation.

#### Scenario: Resize while find bar open

- **WHEN** the terminal is resized, creating a new history generation, while a search is displayed
- **THEN** stale match locations are discarded and the same query is searched again on the new generation

#### Scenario: Stale search reply

- **WHEN** a search reply from a previous generation arrives after newer metadata
- **THEN** the client discards it without applying highlights or jumping
