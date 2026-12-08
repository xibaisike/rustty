# Spec Delta

<!-- Stacks on add-lsp-editor-integration and fix-lsp-definition-navigation
     (both fully implemented, pre-archive): MUST archive after them so the LSP
     binding and location-navigation requirements exist in the main spec first. -->

## ADDED Requirements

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