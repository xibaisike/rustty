# Spec Delta

## ADDED Requirements

### Requirement: Keep-alive zone panes
Surfaces that hold live state — the terminal and editor surfaces — SHALL render in keep-alive panes: one pane per surface instance whose content moves with it between zone bodies. Switching a zone's active surface or moving a surface between zones SHALL NOT remount it or lose its state: a terminal keeps its scrollback, and an editor keeps its text, undo history, and cursor.

#### Scenario: Switching back restores surface state
- **WHEN** the user switches a zone away from the editor surface and back
- **THEN** the file is still open with its undo history and cursor intact

#### Scenario: Moving a stateful surface keeps its state
- **WHEN** an editor surface moves to another zone
- **THEN** its text, undo history, and cursor carry with it without a reload

### Requirement: Multi-instance surface tabs
The editor and terminal surfaces SHALL be multi-instance: each instance — an open file, a terminal — SHALL be a tab in its zone's strip, and a zone's strip SHALL list the instances of its active multi-instance surface. The strip SHALL allow reordering and closing tabs, and activating a tab SHALL show that instance as the zone's active view.

#### Scenario: Open files list as tabs
- **WHEN** two files are open in the editor surface of one zone
- **THEN** the zone's strip lists both and activating a tab shows that file

#### Scenario: Closing a tab keeps its siblings
- **WHEN** the user closes one of two editor tabs in a zone
- **THEN** the other file remains open and shown in that zone
