# Spec Delta

## MODIFIED Requirements

### Requirement: File Surface

The kit SHALL provide a file-browser surface presenting a workspace tree and a content region: a path header that names the located path, a quiet toolbar region, a tree of directories and files, per-row status, and hover-revealed row actions. The tree SHALL accept consumer seams for per-row icon rendering and for one inline editing input row, so callers own icon theming and create/rename policy while the kit owns presentation and input behavior.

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

#### Scenario: The consumer paints row icons
- **WHEN** a consumer supplies a row-icon renderer
- **THEN** every row's kind icon comes from that renderer for the row's node and expansion state, and rows render the kit's default folder and file glyphs when no renderer is supplied

#### Scenario: Inline editing row
- **WHEN** a consumer sets the tree's editing state — either replacing one row for a rename or inserting under a parent for a creation
- **THEN** the tree renders one focused input row at the matching indent with the consumer's initial text selected; committing reports the trimmed name through the consumer's callback, cancelling reports the cancel, and a consumer-supplied error message renders on the row

#### Scenario: The editing row stays out of tree navigation
- **WHEN** the editing input row is open
- **THEN** the tree's arrow-key navigation and roving tab index skip it, and keyboard events inside the input do not trigger tree row activation
