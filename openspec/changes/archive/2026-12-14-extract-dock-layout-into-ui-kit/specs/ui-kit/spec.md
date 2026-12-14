# Spec Delta

## ADDED Requirements

### Requirement: Dock Zone Frame Surface

The kit SHALL provide a dock zone frame surface rendering one active view beside the caller's work area: a header naming the view with caller-slotted toolbar content, a resize handle on the edge facing the work area, an expand control that overlays the work area without resizing the docked region, and animated open and close. All view facts and sizes SHALL arrive as props; resize, expand, and close intents SHALL leave as callbacks.

#### Scenario: Resizing reports the settled size
- **WHEN** the user drags the frame's resize handle and releases
- **THEN** the frame reports the final size through its callback, clamps it between the zone minimum and the space that leaves the work area its minimum, and never emits intermediate sizes as commits

#### Scenario: Size is caller-controlled
- **WHEN** the caller re-renders the frame with the same open view and size props
- **THEN** the frame renders exactly that size and does not change it in response to a pointer event except by calling back

#### Scenario: Expanding overlays the work area
- **WHEN** the user activates the frame's expand control
- **THEN** the frame reports the toggle, a spacer holds the docked size in the layout while the frame overlays the work area at its own size, and activating again returns it

#### Scenario: The view's toolbar lands in the header
- **WHEN** the caller supplies header slot content for the active view
- **THEN** the frame renders it in its header row between the title and the frame actions

#### Scenario: A closing frame animates before leaving the accessibility tree
- **WHEN** the open prop turns false
- **THEN** the frame's content animates out and only after the animation settles is the content removed from the accessibility tree

### Requirement: Dock Context Rail Surface

The kit SHALL provide a vertical icon rail surface: tonal active state for caller-lit items, delayed tooltips naming and describing each item, numeric badges capped at 99+ and folded into the accessible name, drag reordering that reports a new order, drag-out zone-move intent, hover and leave intents carrying the pointer type, vertical arrow-key navigation, and a caller-driven order-number reveal. A narrow mode SHALL turn the same strip horizontal along the shell's bottom edge: items flowing left to right, Left/Right arrow navigation, tooltips opening upward, and the strip's top edge as the drag-out boundary.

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
- **THEN** the surface reports a zone-drag intent for that item instead of a reorder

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

### Requirement: Rail Peek Preview Surface

The kit SHALL provide a floating preview card that renders one caller-peeked view over the work area at a dock edge, sized from a caller size, animated in and out, with the view's title, header slot, and a close control; the preview SHALL NOT resize, remount, or restate the docked layout.

#### Scenario: A peek renders the caller's view
- **WHEN** the caller sets a peek with a view and its content
- **THEN** the card renders that view at the caller-provided size over the work area, and no docked region changes size or state

#### Scenario: Dismiss intents
- **WHEN** the user activates the close control, or the pointer leaves the card by the caller's policy
- **THEN** the surface reports the dismiss intent and the caller decides the exit

#### Scenario: The exiting card is inert
- **WHEN** the card is in its exiting phase
- **THEN** it is inert and out of the accessibility tree until it is gone

#### Scenario: The peeked view's toolbar lands in the card header
- **WHEN** the peeked view publishes header slot content
- **THEN** the card renders it in its own header without touching any docked frame's header

### Requirement: Zone Drop Overlay Surface

The kit SHALL provide a pointer-transparent overlay the caller presents while a drag is active: a dimming scrim, one positioned target per caller-measured drop region with its label, the hovered target highlighted, and a chip naming the dragged item that follows the pointer from its own writes rather than re-renders.

#### Scenario: Targets appear during a drag
- **WHEN** the caller activates the overlay with measured region rectangles
- **THEN** one target renders per region at its rectangle over the scrim, and nothing in the layout beneath reflows

#### Scenario: The hovered target highlights
- **WHEN** the caller reports the hovered region
- **THEN** that region's target shows its active state and the others stay quiet

#### Scenario: The chip follows the pointer
- **WHEN** the pointer moves during the drag
- **THEN** the chip tracks it without a component re-render per move

#### Scenario: No drag, no overlay
- **WHEN** no drag is active
- **THEN** the overlay renders nothing

### Requirement: Dock Shell Layout

The kit SHALL provide a `DockShell` composition surface: it composes the caller's session sidebar, left zone, workspace column (center header, center host, bottom zone, bottom peek), left peek, and right column into the wide dock row, reserves the context rail's gutter as the row's end margin (never a flex share), and gates the chrome per viewport mode. On a narrow viewport it SHALL render the center column, the context rail laid along the shell's bottom edge in its horizontal narrow form, and a hamburger whose drawer hosts one surface, with a backdrop close seam. The composition SHALL keep the DOM anchors the dock tools read (`data-workspace-row`, `data-workspace-dock`, `data-center-host`, `data-welcome-overlay`, and the `data-cluster-reserve` marker the caller supplies) and SHALL add the glass floating tier to the workspace column. All state and content is controlled: every region, string, and callback arrives through props.

#### Scenario: The rail gutter is reserved by the row
- **WHEN** a consumer composes a right column that floats into the row's end gutter
- **THEN** `.ttyd-workspace-row` reserves `--ttyd-context-rail-width` as its end margin and the rail takes no share of the row's width

#### Scenario: Narrow viewport gates the chrome
- **WHEN** `narrow` is set
- **THEN** the sidebar, cluster chrome, and zones do not render; the hamburger, backdrop, and drawer render instead, with the drawer's `--right` chrome class following the overlay host side, and the right column lies along the shell's bottom edge — the default rail in its horizontal narrow form, hosting nothing beside it

#### Scenario: Panes mount after the frames
- **WHEN** the composition renders
- **THEN** `afterRow` chrome (pane portals, palettes) mounts after the zone frames so frame body refs exist first

### Requirement: Dock Control Cluster

The package SHALL provide the shell's corner cluster: the persistent sidebar toggle (`DockControlCluster`) and the rail-foot actions (`DockClusterActions`). All intents SHALL be controlled props: sidebar open/toggle and peek trigger handlers for the cluster; new-terminal, settings open, and the theme value/toggle — plus the caller-rendered settings dialog and the settings button's focus target — for the actions.

#### Scenario: Corner cluster chrome and measured footprint
- WHEN the cluster renders at the start-top corner of the shell
- THEN it paints the sidebar toggle as pressed only when the sidebar is open, uses the kit glyphs and the rail's tooltip timing for the button chrome, and publishes its measured box to document-level custom properties for the shell's corner-reserve policy

#### Scenario: Rail-foot actions are controlled
- WHEN the actions render with new-terminal, settings, and theme intents
- THEN each action fires through its caller callback, the settings dialog arrives as a caller-rendered element whose open state the caller owns, and the settings button reports `aria-haspopup="dialog"`

#### Scenario: The corner reserve is paid by one named row
- WHEN the shell names a row with the cluster-reserve marker
- THEN that row's leading padding matches the cluster's measured footprint once, transitioning with the kit layout duration, and no other row pays it at the same time

### Requirement: Zone Fit Arbitration

The kit SHALL provide a pure fit planner and a headless arbiter that, from the work row's width and the sides' current sizes, keep the work area at its minimum width: fold the caller's side bar first, then displace the later-opened side zone, and report restore intents as room returns, in the order the pieces gave way.

#### Scenario: The side bar folds first
- **WHEN** an opening side zone would leave the work area below its minimum width
- **THEN** the planner folds the caller's side bar before displacing any zone

#### Scenario: The later-opened side gives way
- **WHEN** folding the side bar is not enough and both side zones are open
- **THEN** the planner displaces the later-opened side zone rather than the earlier one

#### Scenario: Pieces return as room returns
- **WHEN** the row widens past what the folded or displaced pieces need
- **THEN** the arbiter reports each restore intent in the order that piece gave way, unless the caller changed it in between

#### Scenario: The arbiter renders nothing
- **WHEN** the arbiter re-plans on a layout change
- **THEN** it emits intents only through its callbacks and renders no DOM of its own

### Requirement: Session Sidebar Surface

The kit SHALL provide a `DockSidebar` surface: the shell's left column hosting one caller-rendered list, open at a caller-supplied width or collapsed to zero. The collapsed panel SHALL stay mounted through `inert` and `content-visibility` so reopening never rebuilds it, the resize edge SHALL follow the pointer live and commit a width clamped to the chrome's bounds, and the open/close size animation SHALL announce itself through the layout-animation coordinator.

#### Scenario: Open at the persisted width
- **WHEN** the caller renders the sidebar with `open` and a width
- **THEN** the column shows exactly that width and its content, with the resize handle present and the content interactive

#### Scenario: Collapsed keeps its content
- **WHEN** `open` turns false
- **THEN** the column is zero-width, its content stays mounted but inert and paint-skipped (`content-visibility`), and the resize handle is not offered

#### Scenario: A resize drag follows and commits clamped
- **WHEN** the user drags the resize edge
- **THEN** the column follows the pointer without re-rendering its content and reports the settled width clamped between the minimum and maximum, never emitting intermediate sizes

#### Scenario: The geometry defaults travel with the chrome
- **WHEN** the caller omits the bounds
- **THEN** the sidebar uses the kit's default width and minimum/maximum, and the clamp helper returns the same numbers

### Requirement: Sidebar Peek

The package SHALL provide a `useDockSidebarPeek` hook owning the collapsed sidebar's hover-peek state machine: a mouse on the caller's toggle floats the sidebar over the work area, leaving slides it back after a grace, a focused field or portalled popup the reader opened holds it open, and Escape or an outside press dismisses at once. The hook SHALL return the phase, slide duration, overlay ref, and the toggle/overlay handlers the caller wires to the cluster and the sidebar.

#### Scenario: Hover slides the sidebar out and back
- **WHEN** a mouse pointer enters the wired toggle
- **THEN** the peek enters the `in` phase and the work area never resizes; after the pointer leaves past the grace it enters `out`, and the slide's end clears it

#### Scenario: Only a mouse may peek
- **WHEN** a touch or pen pointer enters the toggle
- **THEN** the peek stays off, reading as a click intent

#### Scenario: Reader work holds the peek open
- **WHEN** a field inside the floating sidebar keeps focus, or a portalled popup is open
- **THEN** the leave grace re-checks and the sidebar stays up until the reader is done

#### Scenario: Escape and outside presses dismiss immediately
- **WHEN** Escape is pressed or the pointer presses outside the sidebar and its popups
- **THEN** the sidebar starts its slide-back without waiting for the leave grace

### Requirement: Dock Shell Keyboard Chords

The package SHALL provide a `useDockShellKeyboard` hook owning the shell's keyboard seam: a capture-phase window listener matching the caller-resolved sidebar-toggle, right-zone-toggle, and digit-activate chords on `KeyboardEvent.code` plus exact modifiers, routing each to the caller's intent with the press prevented and stopped from reaching a focused editor or terminal, and revealing the rail's order numbers while a chord modifier is held until a digit consumes the hold.

#### Scenario: Chords route to intents
- **WHEN** the listener matches a toggle-sidebar, toggle-right-zone, or activate-surface chord
- **THEN** exactly that intent fires, the event is prevented and stopped, and a non-matching chord does nothing

#### Scenario: A held modifier reveals order numbers
- **WHEN** a chord modifier stays down past the hold delay
- **THEN** the reveal turns on until the last modifier lifts or a digit consumes the hold

#### Scenario: Live resolution honors a rebind
- **WHEN** the caller supplies a live chord resolver
- **THEN** a rebind from the resolver's source takes effect on the next press without the shell re-rendering

#### Scenario: The seam can be gated
- **WHEN** the caller's enable predicate is false
- **THEN** matching is inert while modifier tracking continues, and true restores the chords

### Requirement: Dock Host Tab Strip

The kit SHALL provide a `DockHostTabsRow` surface: one sortable strip of the caller-described tabs homed in a host — a zone or the center alike — with per-tab activate and close, a context menu moving a tab to every other host, drag reordering within the host, and a drag-out seam that hands the caller the row's screen bounds so its zone move can offer drop targets. A zone with no homed tabs SHALL render no strip while the center keeps its bar.

#### Scenario: Tabs render from descriptors
- **WHEN** the caller supplies ordered tab descriptors with keys, labels, and optional icons
- **THEN** the strip renders each tab with its key as the sortable anchor, its label, and its icon when one is set, with the shown key marked active and each close control named for its tab

#### Scenario: Intents leave by callback
- **WHEN** a tab is activated, its close control is pressed, a drag settles on another tab, or the move menu picks a host
- **THEN** the corresponding activate, close, reorder, or move-to-host callback fires with the tab key, never mutating caller state itself

#### Scenario: The move menu excludes the current host
- **WHEN** the tab's context menu opens
- **THEN** it lists every other host — including the center for a zone tab — with the kit's localized labels

#### Scenario: Drag-out hands the row bounds to the caller
- **WHEN** a tab drag starts
- **THEN** the caller's drag-start callback receives the tab and the row's screen bounds, the end callback's true result suppresses a reorder, and a cancel drops the caller's gesture

#### Scenario: Only the center keeps an empty bar
- **WHEN** a zone host has no homed tabs
- **THEN** the zone renders no strip while the center keeps its terminal bar anchor
