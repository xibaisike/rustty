# Spec Delta

<!-- Stacks on add-lsp-editor-integration's in-flight file-explorer delta
     (fully implemented, pre-archive): MUST archive after it. -->

## ADDED Requirements

### Requirement: LSP resource opening

The app's editor surface SHALL accept a foreign LSP resource from the kit's navigation seam, convert its `file://` URI to a workspace-relative path using the session's reported file root, and open it through the dock's file routing with a reveal intent at the target position. A URI that does not resolve inside the file root SHALL be declined without opening anything.

#### Scenario: Cross-file definition opens at the target
- **WHEN** the editor accepts a definition location in another workspace file
- **THEN** the file opens through the normal file-routing rules and the editor reveals the definition's line and column

#### Scenario: Already-open target reveals without duplicating
- **WHEN** the target file is already open in an editor
- **THEN** the reveal intent reaches that editor and no duplicate surface is created by the navigation itself

#### Scenario: Foreign URI declined
- **WHEN** the resource URI resolves outside the session's file root
- **THEN** the callback declines and no file opens

#### Scenario: No session file root declines
- **WHEN** the session has not reported its file root (handshake incomplete or exited)
- **THEN** the callback declines and no file opens