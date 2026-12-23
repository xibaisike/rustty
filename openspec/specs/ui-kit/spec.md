# ui-kit Specification

## Purpose
The `ui-kit` capability provides ttyx frontends with a coherent design system: warm light/dark theme tokens, an elevation/motion/typography grammar, accessible primitive components, a type-safe SVG sprite icon system, and composed surface exemplars — developed and verified independently of any consuming app through a Storybook workbench.

## Requirements

### Requirement: Theme Token System

The ui-kit SHALL provide semantic design tokens as CSS custom properties for a light theme and a dark theme, covering surface hierarchy, interactive states, status, primary accent, borders, elevation inputs, and a typography scale. Component visual states (hover, active, pressed, selected, disabled) SHALL be derived from base tokens via CSS `color-mix()` arithmetic, so re-tuning a base token re-tunes every derived state. Components SHALL NOT contain hardcoded hex color values.

#### Scenario: Light theme by default
- **WHEN** a consuming app loads the kit's styles without setting any theme class
- **THEN** the light theme tokens apply at the root element and all primitives render in the light theme

#### Scenario: Dark theme via root class
- **WHEN** the consuming app adds the `.dark` class to the root element
- **THEN** the dark theme tokens apply and every kit component restyles without any component-level change

#### Scenario: Derived interactive states
- **WHEN** a primitive defines a hover, active, pressed, or selected background or border
- **THEN** that value is computed from a base token through `color-mix()`, such that overriding the base token updates the derived state

### Requirement: Elevation and Motion Grammar

The kit SHALL provide elevation utilities that render controls with an inset hairline and soft shadow ("raised" physical metaphor), tiered glass-surface tokens (blur, opacity, saturation) that vary by surface kind, and motion rules that animate color properties only over a short standard duration. The kit SHALL provide a mechanism that suppresses all transitions and animations while a theme switch is in progress.

#### Scenario: Raised controls read consistently across themes
- **WHEN** the raised elevation utility is applied to a control in either theme
- **THEN** the control shows the inset hairline and soft shadow defined for that theme, with dark-theme-specific calibration

#### Scenario: No transition flash during theme switch
- **WHEN** the consuming app toggles the theme class with the kit's switching-suppression mechanism active
- **THEN** no color transitions or animations play during the swap

#### Scenario: Interactive transitions affect color only
- **WHEN** a primitive responds to hover, active, focus, or disabled state changes
- **THEN** only color-related properties (background, border, text color, opacity) transition; layout-affecting properties do not animate

### Requirement: Semantic Typography Scale

The kit SHALL provide named typography roles (at minimum: UI header, UI label, meta, micro, code) exposed as utility classes, each pairing its role-defined font size with a line-height rounded to whole device pixels. Chrome text in kit components SHALL be addressed by role, not by raw pixel size.

#### Scenario: Role classes carry pixel-honest line-heights
- **WHEN** a typography role class is applied
- **THEN** the element uses the role's token-driven font size and a line-height rounded to a whole device pixel

#### Scenario: Re-tuning a role propagates
- **WHEN** the base token for a typography role is changed
- **THEN** every element using that role's class reflects the change without per-component edits

### Requirement: Primitive API and Behavior Parity

Kit primitives SHALL be class-styled wrappers over headless behavior primitives, exposing the reference component APIs (documented variants and sizes, `asChild`/slot composition where offered by the reference) and preserving the headless layer's accessibility behavior — keyboard navigation, focus management, and ARIA semantics — without behavioral overrides.

#### Scenario: Keyboard behavior is inherited, not re-implemented
- **WHEN** a user interacts with the dialog, select, context-menu, dropdown-menu, or switch using only the keyboard
- **THEN** navigation, activation, and dismissal follow the underlying headless primitive's default behavior

#### Scenario: Variant and size props map to the design grammar
- **WHEN** a primitive is rendered with any documented variant/size combination
- **THEN** the result matches the design grammar (tokens, elevation, typography roles) for that combination in both themes

#### Scenario: Slot composition renders the child element
- **WHEN** a composition-supporting primitive (e.g., button) is used in its child-composition mode
- **THEN** it renders its child element with the primitive's styles and behavior merged onto it

### Requirement: Internationalization Seam

User-facing strings built into kit components SHALL default to English and SHALL be overridable through a kit-level provider without modifying component source. The kit SHALL accept a direction flag, and direction-aware layout utilities SHALL respect it.

#### Scenario: English defaults without a provider
- **WHEN** kit components render outside any kit provider
- **THEN** all built-in strings render in English

#### Scenario: Overrides replace strings globally
- **WHEN** a consuming app provides alternate strings through the kit provider
- **THEN** affected components render the provided strings

#### Scenario: RTL flag flips direction-aware utilities
- **WHEN** the kit provider is configured for a right-to-left direction
- **THEN** start/end-aligned utilities and hover-action masks mirror accordingly

### Requirement: Icon Sprite System

The kit SHALL render icons through a single injected SVG sprite of `<symbol>` entries, referenced by type-safe icon names. The sprite SHALL be regenerable by a script that scans kit sources for icon-name usages and produces a sprite containing only the used glyphs, plus explicitly registered custom glyphs sharing a 24×24 viewBox and `currentColor` behavior.

#### Scenario: Sprite injects once on first use
- **WHEN** the first icon component mounts in a document
- **THEN** the sprite is injected exactly once, and subsequent icons reuse it

#### Scenario: Unknown names fail type-checking
- **WHEN** a developer references an icon name not present in the generated sprite
- **THEN** the TypeScript compiler reports an error

#### Scenario: Adding an icon is a scan-and-regenerate step
- **WHEN** a new icon name is used in kit sources and the generation script runs
- **THEN** the script adds the corresponding glyph to the sprite, and it SHALL warn when a used name cannot be resolved to a known glyph

### Requirement: Surface Exemplars

The kit SHALL provide composed surface components built exclusively from kit primitives, tokens, and utilities: the small exemplars (panel chrome, toolbar, hover-action row, empty state) and the view surfaces that follow the same grammar. Surfaces SHALL NOT depend on an application store, router, or network client. Hover-revealed row actions SHALL fade the content they cover instead of shifting layout, and surfaces SHALL keep chrome quiet at rest.

#### Scenario: Hover reveals actions without layout shift
- **WHEN** the pointer hovers a hover-action row
- **THEN** the row's actions appear over the row's trailing content, which fades beneath them via a mask, and the row's geometry does not change

#### Scenario: Panel chrome scrolls its own region
- **WHEN** panel content exceeds the panel's height
- **THEN** the panel's content region scrolls within the panel while header chrome remains fixed, and the document body does not scroll

#### Scenario: A surface renders with no application running
- **WHEN** a surface is mounted in the workbench against in-memory fixtures
- **THEN** it renders complete, interactive chrome without issuing a request or reading an app store

### Requirement: Storybook Workbench

The kit SHALL include a Storybook workbench with stories covering foundations (color tokens, typography, elevation, motion, glass, icons), every shipped primitive's documented variants, and every surface exemplar. The workbench SHALL provide a light/dark toggle that flips the theme class on the preview root. The workbench SHALL build and run without importing any consuming application package.

#### Scenario: Theme toggle restyles all stories
- **WHEN** the workbench's theme toggle is switched
- **THEN** every story re-renders in the selected theme without reloading

#### Scenario: Primitive coverage is complete
- **WHEN** a primitive ships in the kit's public entry point
- **THEN** at least one story exists demonstrating its documented variants and sizes

### Requirement: Consumer Integration Contract

The kit SHALL declare `react` 19, `react-dom` 19, and `tailwindcss` 4 as peer dependencies, and SHALL be consumable as an npm `file:` dependency that ships TypeScript source and a CSS entry point. The kit SHALL additionally ship a prebuilt Monaco static-asset artifact under `dist/monaco`, produced by the kit's monaco build script and served by the consumer at a documented path; beyond that build script and serving step, no build SHALL be required by the consumer beyond their normal Vite/Tailwind pipeline. The kit SHALL document the Tailwind scan requirement and the Monaco asset-serving contract.

#### Scenario: file: consumption resolves and compiles
- **WHEN** a consuming package depends on the kit via a `file:` path and imports a component and the style entry
- **THEN** the consumer's dev server and production build compile the kit from source and resolve peer dependencies from the consumer

#### Scenario: Kit utilities exist after a consumer Tailwind build
- **WHEN** the consumer builds with Tailwind 4 and its configuration includes the kit's sources as documented
- **THEN** the kit's utility classes and token utilities used by its components are present in the emitted CSS

#### Scenario: Peer mismatch is visible at install
- **WHEN** a consumer with an incompatible React or Tailwind major version installs the kit
- **THEN** the package manager reports the peer dependency mismatch

#### Scenario: Monaco artifact serves without bundling
- **WHEN** a consumer runs the kit's monaco build script and copies or serves `dist/monaco` from its output directory
- **THEN** editors load Monaco lazily from those served assets, and the consumer's own bundle contains no Monaco code

### Requirement: File Surface

The kit SHALL provide a file-browser surface presenting a workspace tree and a content region: a path header that names the located path, a quiet toolbar region, a tree of directories and files, per-row status, and hover-revealed row actions.

#### Scenario: Expanding a directory reveals its children
- **WHEN** the user activates a collapsed directory row
- **THEN** the row toggles to expanded, its children render indented one level beneath it, and the caller receives the toggle for that path

#### Scenario: A directory whose children are not loaded yet
- **WHEN** a directory is marked as having children but none are supplied
- **THEN** the row renders an expand affordance and, once requested, shows a pending state until children arrive, keeping its row identity and scroll position

#### Scenario: Tree rows carry status
- **WHEN** a row's node has a status flag
- **THEN** the row renders the matching status letter or marker and its accessible name includes the node name

#### Scenario: Activating a file
- **WHEN** the user activates a file row
- **THEN** the surface reports the activation through its callback and marks the row selected, without changing which node is expanded

#### Scenario: Row actions
- **WHEN** the pointer hovers a tree row that has actions
- **THEN** the actions fade in over the row's trailing content without shifting the row's geometry, and keyboard focus on the actions reveals them as hover does

#### Scenario: Content region hosts the caller's pane
- **WHEN** a consumer passes an editor or preview element into the surface's content region
- **THEN** the region renders that element unchanged, fills the remaining height, and scrolls it independently of the tree

### Requirement: Git Surface

The kit SHALL provide a repository surface presenting working-tree changes and commit affordances: a header naming the repository context, change groups for staged, unstaged and untracked entries, per-change actions, a commit box, and a diff region for the selected change.

#### Scenario: Changes group by state
- **WHEN** changes are supplied across staged, unstaged and untracked states
- **THEN** each group renders under its own heading with its count, and a path appears once, in the group its state places it in

#### Scenario: No changes
- **WHEN** no changes are supplied for a repository that exists
- **THEN** the surface shows an empty state and keeps the commit box visible but disabled with its reason

#### Scenario: Repository state
- **WHEN** the surface is told the directory has no repository, or that repository discovery failed
- **THEN** it renders the corresponding state with a single recovery action and no change rows

#### Scenario: Per-change actions
- **WHEN** the user invokes stage, unstage, or discard on a change row
- **THEN** the surface reports the change and the action through its callback and does not alter the supplied change list itself

#### Scenario: Commit box
- **WHEN** the user edits the commit message
- **THEN** the surface reports the new value, and the commit action fires only when the caller reports the commit as submittable

#### Scenario: Commit unavailable
- **WHEN** the caller reports the commit as busy or blocked
- **THEN** the commit action is disabled, its reason is reachable to assistive technology, and no submit fires

#### Scenario: Diff region
- **WHEN** a consumer passes a diff pane into the surface's diff region and a change is selected
- **THEN** the region renders the pane for that selection while the change list keeps its own scroll position

### Requirement: Ported Surface Logic Parity

Logic lifted from OpenChamber's file and git views into the kit SHALL keep its upstream behavior, adapted only to the kit's types and seams, and SHALL ship under test.

#### Scenario: Ported module keeps its tests
- **WHEN** a pure module is ported into the kit
- **THEN** the upstream test cases for it run against the kit copy and pass, or, where upstream has no tests for that module, the kit ships characterization tests covering the behavior its surfaces depend on

#### Scenario: Ported markup names its origin
- **WHEN** a surface file reproduces upstream anatomy
- **THEN** it carries a provenance header naming the upstream path and commit, and the provenance sweep accepts it

### Requirement: Surface Coverage In The Workbench

Every surface the kit exports SHALL be demonstrated in the Storybook workbench with fixtures covering its populated, empty, loading, and error states, in both themes.

#### Scenario: An exported surface without a story fails the check
- **WHEN** a surface is exported from the kit's public entry with no story referencing it
- **THEN** the workbench coverage check fails

#### Scenario: Fixtures need no server
- **WHEN** a surface story is opened in either theme
- **THEN** it renders from local fixtures with no network request, and every icon it uses resolves in the kit sprite

### Requirement: Lazy Monaco Load Seam

The kit SHALL expose editor surfaces through a dedicated export subpath, separate from the main entry point, and SHALL load the Monaco runtime on first editor mount from a prebuilt static asset served outside the consumer's JavaScript bundle. The asset base URL SHALL default to a documented path resolved against the document base URI and SHALL be overridable per application.

#### Scenario: Bundles skip Monaco until an editor is mounted
- **WHEN** a consumer imports the kit and never mounts an editor surface
- **THEN** the consumer's compiled bundle contains no Monaco code and no Monaco asset request is made

#### Scenario: First mount loads Monaco once
- **WHEN** the first editor surface mounts
- **THEN** the seam loads the Monaco loader and core exactly once, and every later mount reuses the same resolved runtime instead of re-fetching it

#### Scenario: Asset base is configurable
- **WHEN** the application is served from a subdirectory or provides an explicit asset base URL
- **THEN** all Monaco chunks, workers, and CSS resolve from that base without any consumer code touching the loader directly

#### Scenario: Load failure is surfaced, not silent
- **WHEN** Monaco assets are missing or fail to load
- **THEN** the seam rejects with an error the editor surface renders as an error state, and no unhandled rejection occurs

### Requirement: Code Editor Surface

The kit SHALL provide a code editor component that receives its content and language through props and reports edits and save intent through callbacks, following the kit's runtime-free data seam.

#### Scenario: Content renders with its language
- **WHEN** the component mounts with text and a language identifier
- **THEN** the editor shows that text with the language's syntax highlighting, and changing the language prop re-applies highlighting to the same text

#### Scenario: Edits are reported to the caller
- **WHEN** the user types or pastes into the editor
- **THEN** the change callback fires with the new full text, and the component issues no request and persists nothing itself

#### Scenario: External content changes replace the buffer
- **WHEN** the caller re-renders with different content for the same file
- **THEN** the editor shows exactly the new content without the component remounting or losing focus management

#### Scenario: Read-only editing is inert but navigable
- **WHEN** the component is mounted read-only
- **THEN** buffer content cannot be modified while selection, navigation, and find remain available

#### Scenario: Save intent reaches the caller
- **WHEN** the user presses the platform save chord in the editor
- **THEN** the kit calls the caller's save callback and prevents the browser default; the kit performs no save itself

#### Scenario: The caller names the document above the canvas
- **WHEN** the component is given a path and a list of actions
- **THEN** a header row shows the path as breadcrumbs with its file name last, the actions as labelled icon buttons, an unsaved marker when the caller reports the buffer dirty, and any notice the caller passes under the row — and the component still fetches nothing and owns no save logic itself

#### Scenario: The built-in save action follows the save callback
- **WHEN** the caller provides a save callback without naming a save action of its own
- **THEN** the header appends a save control that invokes that callback, and the caller can restate its label and sensitivity or drop it entirely

#### Scenario: The header pairs the path with editor verbs
- **WHEN** the header is given a path, and the caller supplies a split handler
- **THEN** the breadcrumb bar separates segments with chevrons and marks the file's glyph and name last, the split control invokes that handler, and a copy-path control writes that path to the clipboard and announces the result

#### Scenario: Built-in editor verbs stay the caller's to restate or drop
- **WHEN** the caller restates or drops the split and copy-path controls
- **THEN** the controls take the caller's fields or disappear, and the split control is absent when neither a handler nor an override gives it something to do

#### Scenario: A breadcrumb level drops down its siblings
- **WHEN** the caller supplies a siblings resolver and a navigation handler
- **THEN** clicking a path segment opens a menu of that level's siblings — a loading row while a promise is pending — choosing a file navigates to it, choosing a folder opens that folder's level in place, an empty level is named rather than left blank, and the current entry is marked

#### Scenario: The trail continues into the document's symbols
- **WHEN** the caller supplies the document's symbol tree and the active symbol ids
- **THEN** the file path is followed by the symbol path to the cursor, the last symbol is current, each symbol crumb drops down its same-level symbols and their members, and a stale id ends the trail at the last symbol found rather than blanking the bar

#### Scenario: The header survives the runtime's own states
- **WHEN** the runtime has not finished loading, or failed to load
- **THEN** the header row stays visible and readable, and the skeleton or error state covers the canvas region only

### Requirement: Diff Editor Surface

The kit SHALL provide a diff editor component that receives original and modified documents through props, renders them unified (single-pane with inline change blocks) by default, and supports a side-by-side mode, read-only, per the caller's configuration.

#### Scenario: Unified diff renders both versions
- **WHEN** the component mounts with original and modified text and a language
- **THEN** changed regions are highlighted inline in one scrollable view, the modified side is read-only, and the rendering needs no interaction with any application store

#### Scenario: Side-by-side mode is selectable
- **WHEN** the component is configured for side-by-side layout
- **THEN** the two documents render as linked panes with the same change decorations

#### Scenario: Documents update in place
- **WHEN** the caller swaps either document while the component stays mounted
- **THEN** the diff re-renders from the new pair without the editor runtime reloading

#### Scenario: The diff wears the same header
- **WHEN** the component is given a path and actions
- **THEN** it renders the code editor's header anatomy, with toggle actions carrying a pressed state and the notice row under it

### Requirement: Token-Derived Editor Themes

The kit SHALL define Monaco themes for the kit's light and dark themes whose editor colors derive from kit design tokens, and SHALL re-apply the active theme to mounted editors when the root theme class changes.

#### Scenario: Editor matches the kit theme
- **WHEN** an editor renders in the light or dark kit theme
- **THEN** background, foreground, selection, current line, gutter, and diff change colors come from the kit token mapping, not from Monaco defaults, in both themes

#### Scenario: Theme switch restyles live editors
- **WHEN** the consuming app toggles the root theme class while editors are mounted
- **THEN** every mounted editor switches theme without remounting and without a flash of Monaco default colors

### Requirement: Monaco Artifact Build

The kit SHALL provide a build step that runs the vendored monaco-editor repository's own build and copies the complete AMD bundle artifact into the kit's `dist/monaco` directory, and SHALL generate Monaco typings into kit sources following the kit's existing generate-into-src pattern. Generated artifacts SHALL NOT be committed to version control.

#### Scenario: Build produces the served artifact
- **WHEN** the kit's monaco build script runs with the vendored repository present
- **THEN** `dist/monaco` contains the full built tree — loader, editor core and CSS, language contributions and chunks, and worker assets — such that lazy loading never 404s for a shipped language

#### Scenario: Missing artifact fails with a pointer
- **WHEN** a consumer compiles or serves while `dist/monaco` does not exist
- **THEN** the failure names the kit's monaco build script as the remedy rather than surfacing as a runtime 404 storm

#### Scenario: Typings build without Monaco installed
- **WHEN** the kit type-checks on a clean clone that has not run the monaco build
- **THEN** editor sources type-check against the committed generated typings, with no Monaco package required in any `node_modules`

### Requirement: Surface Data Seam

Surfaces SHALL receive all state through props and report every user intent through callbacks. A surface SHALL NOT fetch, subscribe to a store, or persist state that the caller owns. Third-party editor runtimes SHALL NOT be bundled through the consumer's JavaScript pipeline; surfaces that need them SHALL load the runtime from the kit's own prebuilt artifact through the kit's load seam, with all document content supplied by the caller.

#### Scenario: Selection and expansion are caller-controlled
- **WHEN** the caller re-renders a surface with the same selection or expansion values it started with
- **THEN** the surface shows exactly those values, and it does not change them in response to a pointer or key event except by calling back

#### Scenario: Editor runtimes enter the kit only through the load seam
- **WHEN** the editor surfaces are used
- **THEN** neither the kit's nor the consumer's dependency set contains a Monaco npm package, the runtime arrives solely from the kit's served artifact, and editor content originates from the caller

#### Scenario: Surface copy is localizable
- **WHEN** a consuming app overrides the kit's file and git string groups
- **THEN** every surface label, action, state, and disabled reason renders from the override, and defaults apply when no provider is present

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

### Requirement: Import-path links

While an LSP binding is attached, module specifiers in import and export statements SHALL render as clickable links spanning the whole specifier, resolved through the document's definition request, and activating a link SHALL navigate through the editor's existing location-navigation seam.

#### Scenario: Import path underlines on hover
- **WHEN** the pointer hovers a module specifier whose definition the server resolves
- **THEN** the whole specifier renders with the clickable-link underline affordance

#### Scenario: Activating a cross-file import link opens the target
- **WHEN** the user activates a link on a specifier pointing at another workspace file
- **THEN** navigation delegates to the caller's resource-open callback and the target opens at the resolved location

#### Scenario: Unresolvable specifier is not a link
- **WHEN** the definition request for a specifier returns no location
- **THEN** the specifier renders as plain text with no link affordance

#### Scenario: Unbound editors produce no import links
- **WHEN** no LSP binding is attached to the editor
- **THEN** no import-path links are produced and the text is unchanged

#### Scenario: Unbind removes the link source
- **WHEN** the binding is released or the editor unmounts
- **THEN** the link provider registration is disposed and later link requests from other editors are unaffected
