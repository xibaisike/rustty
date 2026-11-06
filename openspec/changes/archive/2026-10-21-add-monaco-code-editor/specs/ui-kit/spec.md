# Spec Delta

## ADDED Requirements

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

## REMOVED Requirements

### Requirement: Runtime-Free Surface Data Seam

**Reason**: The change deliberately reverses the seam's editor-exclusion scenario ("No editor or diff implementation enters the kit"): the kit now owns monaco-backed editor and diff surfaces. The requirement continues as "Surface Data Seam" below — delta tooling cannot express retiring a single scenario inside a requirement, so the amended contract is reintroduced under the new title carrying every behavior except the exclusion.

**Migration**: The props-in/callbacks-out and copy-localization guarantees continue under "Surface Data Seam". The only bound that changes is the exclusion: editor content still comes from the caller, but the editor *runtime* may now arrive via the kit's own prebuilt artifact, never bundled through the consumer's JavaScript pipeline.

## ADDED Requirements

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

## MODIFIED Requirements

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
