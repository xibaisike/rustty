# Spec Delta

## MODIFIED Requirements

### Requirement: Keep-alive zone panes
The surfaces that hold live state — the terminal, editor, diff, and notebook surfaces — SHALL render in keep-alive panes: one pane per instance whose content moves with it between host bodies, the three zones and the center. Activating another tab or moving an instance between hosts SHALL NOT remount it or lose its state: a terminal keeps its scrollback, an editor keeps its text, undo history, and cursor, a diff keeps its loaded content, and a notebook keeps its cell document, streamed output, and live run attachments.

#### Scenario: Switching back restores surface state
- **WHEN** the user switches a zone away from a file's tab and back
- **THEN** the file is still open with its undo history and cursor intact

#### Scenario: Moving a stateful surface keeps its state
- **WHEN** a file's tab moves from a zone to the center
- **THEN** its text, undo history, and cursor carry with it without a reload

#### Scenario: A moved notebook keeps streaming
- **WHEN** a notebook tab with a live run moves between hosts or behind another tab
- **THEN** its pane is not remounted and its output continues streaming in place

### Requirement: Multi-instance surface tabs
The editor, diff, terminal, and notebook surfaces SHALL be multi-instance. A host — a left, right, or bottom zone, or the center — SHALL show one tab strip listing every instance homed in it across all four surfaces, in a single user-controlled order. The strip SHALL allow drag-reordering tabs across surfaces and closing tabs; activating a tab SHALL make its pane the host's visible pane. The strip's tabs SHALL remain listed while another surface's panel temporarily replaces the visible pane.

#### Scenario: Open files list as tabs
- **WHEN** two files are open in the editor surface of one zone
- **THEN** the zone's strip lists both and activating a tab shows that file

#### Scenario: Files and a terminal share one strip
- **WHEN** two files and a terminal instance are open in one zone
- **THEN** the zone's strip lists all three tabs and activating a tab shows that pane

#### Scenario: A notebook joins a mixed strip
- **WHEN** a notebook document and a terminal instance are homed in one zone
- **THEN** the zone's strip lists both tabs and activating either shows its pane

#### Scenario: Closing a tab keeps its siblings
- **WHEN** the user closes one of two editor tabs in a zone
- **THEN** the other file remains open and shown in that zone

#### Scenario: Tabs wait behind a panel
- **WHEN** a single-instance panel becomes active in a zone whose strip shows tabs
- **THEN** the panel's content replaces the visible pane and the same tabs return, unchanged, when one of them is activated again
