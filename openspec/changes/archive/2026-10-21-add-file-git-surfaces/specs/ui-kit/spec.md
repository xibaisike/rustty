# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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

### Requirement: Runtime-Free Surface Data Seam

Surfaces SHALL receive all state through props and report every user intent through callbacks. A surface SHALL NOT fetch, subscribe to a store, or persist state that the caller owns, and panes whose runtimes the kit does not own SHALL arrive as children rather than as kit components.

#### Scenario: Selection and expansion are caller-controlled
- **WHEN** the caller re-renders a surface with the same selection or expansion values it started with
- **THEN** the surface shows exactly those values, and it does not change them in response to a pointer or key event except by calling back

#### Scenario: No editor or diff implementation enters the kit
- **WHEN** the surfaces ship
- **THEN** the kit's dependency set is unchanged and it exports no editor, preview, or diff renderer

#### Scenario: Surface copy is localizable
- **WHEN** a consuming app overrides the kit's file and git string groups
- **THEN** every surface label, action, state, and disabled reason renders from the override, and defaults apply when no provider is present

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
