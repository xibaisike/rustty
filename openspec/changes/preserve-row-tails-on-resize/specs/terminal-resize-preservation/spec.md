# Spec Delta

## Purpose

Preserve terminal row content across column-width changes: narrowing hides content beyond the new width instead of discarding it, widening re-exposes it marked as stale, and stale content is transported and rendered distinctly from live content.

## ADDED Requirements

### Requirement: Narrowing columns preserves row content
Narrowing the terminal's column count SHALL NOT discard cell content beyond the new width on any row. Content beyond the current width SHALL be hidden from rendering and export while the width is narrow, and SHALL become visible again when the width is restored.

#### Scenario: Shrink then restore
- **WHEN** a row holds content out to column 119, the width shrinks from 120 to 60 columns, and later restores to 120
- **THEN** the content in columns 60-119 is visible again after the restore

#### Scenario: Hidden tail while narrow
- **WHEN** the width is narrower than a row's retained content
- **THEN** rendered output and exported history rows contain only columns within the current width

### Requirement: Hidden screen content is marked stale
When narrowing hides cells beyond the new width on active-screen rows, those cells SHALL be marked stale; the mark persists while hidden and is visible once a later widen re-exposes them. Rows already in retained history at shrink time SHALL NOT be marked. Marking SHALL be per-cell so multiple shrink/restore cycles and writes at arbitrary columns stay accurate.

#### Scenario: Restore shows the stale range
- **WHEN** a row holds content out to column 119, the width shrinks from 120 to 60 columns, and later restores to 120
- **THEN** the cells in columns 60-119 are visible again and marked stale

#### Scenario: Old scrollback is not marked
- **WHEN** a row already in retained history holds content out to column 119 and the width shrinks to 60 and restores to 120
- **THEN** its columns 60-119 are visible again and not marked stale

#### Scenario: Write between cycles
- **WHEN** after a restore the application writes columns 60-79, the width shrinks to 80 and restores to 120 again
- **THEN** columns 60-79 are not stale (rewritten while visible) and columns 80-119 are stale

### Requirement: Writing or erasing clears staleness
A stale cell SHALL return to normal (non-stale) state when its content is written or erased. Content that is never touched after re-exposure SHALL remain stale.

#### Scenario: Prompt redraw after restore
- **WHEN** the width is restored and the shell redraws its prompt covering only columns 0-49 of a row whose columns 60-119 are stale
- **THEN** columns 0-49 render as live content and columns 60-119 remain stale

#### Scenario: Erase removes stale content
- **WHEN** an erase operation clears a stale cell
- **THEN** the cell holds no content and carries no stale mark

### Requirement: Staleness survives scrollback and history export
A row carrying stale cells SHALL retain its content and stale marks when it scrolls into retained history. History pages exported at the restored width SHALL include the stale cells and their marks, and retained-history search SHALL match stale content like any other retained content.

#### Scenario: Stale row scrolls into history
- **WHEN** a row with a stale tail scrolls off-screen and the user later pages that history row at the restored width
- **THEN** the row includes the tail content with stale marks intact

#### Scenario: Search finds stale content
- **WHEN** the user searches retained history for text that exists only in stale cells at the restored width
- **THEN** the match is reported at its display-row and column like any other match

### Requirement: Cell protocol carries stale state
Screen snapshots, screen diffs, and history pages SHALL carry per-cell stale state, and a cell becoming stale SHALL be emitted by the diff path like any other cell change. Consecutive stale cells SHALL be identifiable as distinct blocks by the client. The binary cell encoding SHALL version this addition so mismatched clients reject frames through the existing version check.

#### Scenario: Diff emits newly stale cells
- **WHEN** a width restore marks previously hidden cells stale
- **THEN** the next screen diff includes those cells with their stale state

#### Scenario: History page carries stale flags
- **WHEN** a history page contains rows with stale cells
- **THEN** the decoded page preserves which cells are stale

### Requirement: Stale blocks render in a secondary color
The terminal surface SHALL render consecutive stale cells as blocks in a secondary (dimmed) color, visually distinct from live content, in both the live screen and loaded history rows. Stale rendering SHALL NOT alter the underlying text used for selection, copy, or search.

#### Scenario: Restored tail renders dimmed
- **WHEN** a screen frame or history row contains a stale block in columns 60-119
- **THEN** that block renders in the secondary color while live columns render normally

#### Scenario: Copy includes stale text
- **WHEN** the user selects and copies a range spanning live and stale cells
- **THEN** the copied text includes the stale cells' content unchanged