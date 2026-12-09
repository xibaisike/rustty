# Spec Delta

<!-- Stacks on add-lsp-editor-integration's in-flight ui-kit delta (fully
     implemented, pre-archive): MUST archive after it so the LSP binding
     requirements exist in the main spec before this one merges. -->

## ADDED Requirements

### Requirement: LSP location navigation

While an LSP binding is attached, the editor SHALL navigate to the locations returned by definition and reference requests: a location whose URI is the bound document's own URI SHALL reveal its selection in the same editor, and any other resource SHALL be offered to the caller's resource-open callback. With no binding attached the editor SHALL register no navigation behavior, and every registration SHALL be removed on unbind or unmount.

#### Scenario: Same-file definition reveals in place
- **WHEN** a definition or reference location targets the bound document's URI
- **THEN** the editor places the cursor at the location's selection and reveals it without opening anything else

#### Scenario: Cross-file location delegates to the caller
- **WHEN** a location targets a URI other than the bound document's
- **THEN** the caller's resource-open callback receives the target URI and selection, and its acceptance completes the navigation

#### Scenario: No callback declines foreign resources
- **WHEN** a location targets another URI and the caller supplied no resource-open callback
- **THEN** the navigation is declined and the current editor is unchanged

#### Scenario: Unbound editors navigate nothing
- **WHEN** no LSP binding is attached to the editor
- **THEN** no LSP navigation behavior is registered and editor behavior is byte-identical to an unbound editor

#### Scenario: Unbind removes the navigation
- **WHEN** the binding is released or the editor unmounts
- **THEN** the navigation registration is disposed and later location requests from other editors are unaffected