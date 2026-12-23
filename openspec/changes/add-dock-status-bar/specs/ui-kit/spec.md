# Spec Delta

## ADDED Requirements

### Requirement: Dock Status Bar Surface

The kit SHALL provide a status bar surface for the shell's bottom edge: a leading and a trailing item group in caller order, each item keyed and rendering a label with an optional icon and a status tone — neutral, success, warning, or danger — folded into its accessible name, an activation intent per item, an optional menu anchored to the item, and a fixed height that truncates rather than grows.

#### Scenario: Items render in their groups

- **WHEN** the caller supplies items for both groups
- **THEN** the leading items render at the start edge and the trailing items at the end edge, in the given order

#### Scenario: An empty group collapses

- **WHEN** a group has no items
- **THEN** that side renders nothing and the bar keeps its height

#### Scenario: The tone reaches assistive technology

- **WHEN** an item reports a state
- **THEN** its accessible name names the item's subject and its current state

#### Scenario: Activation is a controlled intent

- **WHEN** the user activates an item, by pointer or keyboard
- **THEN** the surface reports that item's key through its callback and holds no state of its own

#### Scenario: An item menu closes on Escape

- **WHEN** an item's menu is open and the user presses Escape or clicks outside it
- **THEN** the menu closes and focus returns to the item

#### Scenario: Long labels do not grow the bar

- **WHEN** an item's label is longer than the space available
- **THEN** the bar keeps its height and the label is truncated or hidden

### Requirement: Server message subscription

The kit's LSP client SHALL let a consumer subscribe to server→client notifications it does not otherwise handle, including `window/logMessage` and `window/showMessage`, delivering the method name and params. Delivery SHALL stop when the subscription is disposed or the client is disposed.

#### Scenario: A log message reaches the subscriber

- **WHEN** the server sends a `window/logMessage` notification
- **THEN** the subscriber receives it with its method name and params

#### Scenario: A show-message notification reaches the subscriber

- **WHEN** the server sends a `window/showMessage` notification
- **THEN** the subscriber receives it with its method name and params

#### Scenario: Disposal stops delivery

- **WHEN** the subscription or the client is disposed
- **THEN** no further notifications are delivered and disposing again raises nothing

## MODIFIED Requirements

### Requirement: Dock Shell Layout

The kit SHALL provide a `DockShell` composition surface: it composes the caller's session sidebar, left zone, workspace column (center header, center host, bottom zone, bottom peek), left peek, right column, and status bar — the status bar beneath the wide dock row — reserves the context rail's gutter as the row's end margin (never a flex share), and gates the chrome per viewport mode. On a narrow viewport it SHALL render the center column, the context rail laid along the shell's bottom edge in its horizontal narrow form, the status bar beneath that rail, and a hamburger whose drawer hosts one surface, with a backdrop close seam. The composition SHALL keep the DOM anchors the dock tools read (`data-workspace-row`, `data-workspace-dock`, `data-center-host`, `data-welcome-overlay`, and the `data-cluster-reserve` marker the caller supplies) and SHALL add the glass floating tier to the workspace column. All state and content is controlled: every region, string, and callback arrives through props.

#### Scenario: The rail gutter is reserved by the row
- **WHEN** a consumer composes a right column that floats into the row's end gutter
- **THEN** `.ttyd-workspace-row` reserves `--ttyd-context-rail-width` as its end margin and the rail takes no share of the row's width

#### Scenario: Narrow viewport gates the chrome
- **WHEN** `narrow` is set
- **THEN** the sidebar, cluster chrome, and zones do not render; the hamburger, backdrop, and drawer render instead, with the drawer's `--right` chrome class following the overlay host side, and the right column lies along the shell's bottom edge — the default rail in its horizontal narrow form, hosting nothing beside it

#### Scenario: Panes mount after the frames
- **WHEN** the composition renders
- **THEN** `afterRow` chrome (pane portals, palettes) mounts after the zone frames so frame body refs exist first

#### Scenario: The status bar is a controlled slot
- **WHEN** a consumer supplies a status bar
- **THEN** it renders beneath the workspace row, and an unset slot renders nothing
