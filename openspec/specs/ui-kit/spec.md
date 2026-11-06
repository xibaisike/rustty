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
