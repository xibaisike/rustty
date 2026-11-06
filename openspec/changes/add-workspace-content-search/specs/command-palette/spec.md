# Spec Delta

## Purpose

Provide a global, keyboard-first command overlay that runs registered commands and falls back to workspace filename search, so users can act and navigate from any surface without leaving the keyboard.

## ADDED Requirements

### Requirement: Palette entry and dismissal
The application SHALL bind `Ctrl+Shift+P`(others except mac) and `Cmd+Shift+P`(mac only) to open a centered, modal command palette from any surface. The palette SHALL grab keyboard focus on open, SHALL close on `Escape` or pointer interaction outside its bounds, and SHALL restore focus to the previously focused element when dismissed without action.

#### Scenario: Shortcut opens the palette
- **WHEN** a user presses the palette chord from any surface
- **THEN** a centered overlay appears above the current layout with its input focused

#### Scenario: Escape dismisses
- **WHEN** a user presses `Escape` while the palette is open
- **THEN** the palette closes and focus returns to the element that had focus before it opened

#### Scenario: Outside interaction dismisses
- **WHEN** a user clicks or taps outside the palette
- **THEN** the palette closes without running any command or navigation

#### Scenario: Chord does not fight other find bindings
- **WHEN** the palette chord is pressed
- **THEN** the workspace search view shortcut (`Ctrl+Shift+F`) and the editor-local find (`Ctrl+F`) are untouched

### Requirement: Command registry and command mode
The palette SHALL own a command registry mapping stable command ids to titles and actions. A query entered with a leading `>` character SHALL match registered command titles case-insensitively, and activating a listed command SHALL run its action and close the palette.

#### Scenario: Command mode lists matching commands
- **WHEN** a user types `>sea`
- **THEN** the palette lists registered commands whose titles contain `sea`, such as the search commands

#### Scenario: Running a command
- **WHEN** a user activates a listed command
- **THEN** its action runs — a search command reveals the corresponding panel mode, a navigation command reveals its surface — and the palette closes

#### Scenario: No matching commands
- **WHEN** a `>` query matches no registered command
- **THEN** the palette shows an empty-state message instead of stale results

#### Scenario: Registry accepts new commands
- **WHEN** a feature registers a command with a unique id, title, and action
- **THEN** it appears in command-mode results without palette code changes

### Requirement: Filename search fallback
A query without a leading `>` SHALL search workspace filenames through the filename search endpoint, debounced, using the same case-sensitive substring or `*`/`?` wildcard semantics as the filename search mode. Activating a file result SHALL open it in the editor surface and close the palette.

#### Scenario: Typed query searches filenames
- **WHEN** a user types `config` without a `>` prefix
- **THEN** the palette lists workspace files whose basenames match per the filename endpoint's contract

#### Scenario: Wildcard query
- **WHEN** a user types `*.rs`
- **THEN** the palette lists files whose basenames match the wildcard pattern

#### Scenario: Open the selected file
- **WHEN** a user activates a file result
- **THEN** the file opens in the editor surface per the configured file routing and the palette closes

#### Scenario: Endpoint unavailable
- **WHEN** the filename search endpoint responds that it is unavailable
- **THEN** the palette shows that file search is unavailable and remains open for a different query

#### Scenario: Empty query shows recents or hints
- **WHEN** the palette opens with an empty query
- **THEN** it shows usage hints and any recently opened files available from existing state rather than firing a request

### Requirement: Palette keyboard navigation
The palette SHALL let users move through results with arrow keys, activate the highlighted entry with `Enter`, and expose listbox semantics — an input as the active combobox, results as options, and the highlighted option tracked — so the interaction works for keyboard-only and assistive-technology users.

#### Scenario: Arrow navigation
- **WHEN** results are listed and the user moves the highlight with arrow keys
- **THEN** the highlight wraps or clamps per component convention and the highlighted entry is visually distinct

#### Scenario: Enter activates
- **WHEN** the user presses `Enter` with an entry highlighted
- **THEN** that command or file result activates exactly as a pointer click would

#### Scenario: Assistive technology announces results
- **WHEN** the result list changes
- **THEN** the option count and highlighted option are exposed through the combobox/listbox roles and active-descendant state
