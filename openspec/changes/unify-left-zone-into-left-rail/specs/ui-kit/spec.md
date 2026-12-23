# Spec Delta

## MODIFIED Requirements

### Requirement: Dock Context Rail Surface

The kit SHALL provide a vertical icon rail surface: tonal active state for caller-lit items, delayed tooltips naming and describing each item, numeric badges capped at 99+ and folded into the accessible name, drag reordering that reports a new order, drag-out move intent, hover and leave intents carrying the pointer type, vertical arrow-key navigation, and a caller-driven order-number reveal. An item's context menu SHALL offer one move item per destination the caller lists, including a left-rail move reported as its own intent. A narrow mode SHALL turn the same strip horizontal along the shell's bottom edge: items flowing left to right, Left/Right arrow navigation, tooltips opening upward, and the strip's top edge as the drag-out boundary.

#### Scenario: Lit items show the tonal active state

- **WHEN** an item's id is in the caller's lit set
- **THEN** its icon shows the tonal fill with no border indicator and its pressed state reaches assistive technology

#### Scenario: Hover reveals the tooltip

- **WHEN** the pointer rests on a rail icon for the short delay
- **THEN** a tooltip opens toward the content side naming the item and describing it in one line, plus its badge line when one is set

#### Scenario: A badge folds into the accessible name

- **WHEN** an item carries a positive badge count
- **THEN** the chip shows the count capped at 99+, its accessible name includes the count, and the count leaves once it is zero

#### Scenario: Dragging reorders by callback

- **WHEN** the user drags a rail icon onto another and releases
- **THEN** the surface reports the full resulting order through its callback, and a cancelled drag reports nothing

#### Scenario: Dragging out reports a zone move, not a reorder

- **WHEN** the user drags an icon beyond the rail's edge
- **THEN** the surface reports a drag-out intent for that item instead of a reorder

#### Scenario: The move menu offers the left rail

- **WHEN** the user opens the context menu on an item the caller lists a left-rail move for
- **THEN** the left-rail item appears beside the zone moves and reports its own intent

#### Scenario: The move menu omits what the caller withholds

- **WHEN** the user opens the context menu on an item the caller lists no left-rail move for
- **THEN** only the zone moves appear

#### Scenario: Hover intents carry the pointer type

- **WHEN** the pointer enters or leaves a rail icon
- **THEN** the surface reports the item id with the event's pointer type on entry and a leave intent on exit, and a touch press reads as a selection, never a hover

#### Scenario: Order numbers reveal by prop

- **WHEN** the caller turns on the order-number reveal
- **THEN** each icon shows its 1-based position in the visible order, with the tenth showing 0, until the reveal turns off

#### Scenario: Arrow keys move focus

- **WHEN** focus is in the rail and the user presses the up or down arrow
- **THEN** focus moves to the previous or next icon, wrapping at the ends

#### Scenario: Narrow mode turns the rail horizontal

- **WHEN** the rail renders with `narrow` set (the shell's narrow viewport)
- **THEN** the strip lies along the shell's bottom edge, 44px tall, items flowing left to right with Left/Right arrow navigation wrapping at the ends, tooltips opening upward, and a drag-out reporting the strip's top edge as the boundary

### Requirement: Dock Shell Layout

The kit SHALL provide a `DockShell` composition surface: it composes the caller's session sidebar, workspace column (center header, center host, bottom zone, bottom peek), and right column into the wide dock row, reserves the context rail's gutter as the row's end margin (never a flex share), and gates the chrome per viewport mode. On a narrow viewport it SHALL render the center column, the context rail laid along the shell's bottom edge in its horizontal narrow form, and a hamburger whose drawer hosts one surface, with a backdrop close seam. The composition SHALL keep the DOM anchors the dock tools read (`data-workspace-row`, `data-workspace-dock`, `data-center-host`, `data-welcome-overlay`, and the `data-cluster-reserve` marker the caller supplies) and SHALL add the glass floating tier to the workspace column. All state and content is controlled: every region, string, and callback arrives through props.

#### Scenario: The rail gutter is reserved by the row

- **WHEN** a consumer composes a right column that floats into the row's end gutter
- **THEN** `.ttyd-workspace-row` reserves `--ttyd-context-rail-width` as its end margin and the rail takes no share of the row's width

#### Scenario: Narrow viewport gates the chrome

- **WHEN** `narrow` is set
- **THEN** the sidebar, cluster chrome, and zones do not render; the hamburger, backdrop, and drawer render instead, with the drawer's `--right` chrome class following the overlay host side, and the right column lies along the shell's bottom edge — the default rail in its horizontal narrow form, hosting nothing beside it

#### Scenario: Panes mount after the frames

- **WHEN** the composition renders
- **THEN** `afterRow` chrome (pane portals, palettes) mounts after the zone frames so frame body refs exist first

### Requirement: Zone Fit Arbitration

The kit SHALL provide a pure fit planner and a headless arbiter that, from the work row's width, the caller's side bar, and the side zone's current size, keep the work area at its minimum width: fold the caller's side bar first, then displace the side zone, and report restore intents as room returns, in the order the pieces gave way.

#### Scenario: The side bar folds first

- **WHEN** an opening side zone would leave the work area below its minimum width
- **THEN** the planner folds the caller's side bar before displacing the zone

#### Scenario: The later-opened side gives way

- **WHEN** folding the side bar is not enough for the open side zone
- **THEN** the planner displaces that zone

#### Scenario: Pieces return as room returns

- **WHEN** the row widens past what the folded or displaced pieces need
- **THEN** the arbiter reports each restore intent in the order that piece gave way, unless the caller changed it in between

#### Scenario: The arbiter renders nothing

- **WHEN** the arbiter re-plans on a layout change
- **THEN** it emits intents only through its callbacks and renders no DOM of its own
