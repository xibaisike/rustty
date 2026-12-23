# Spec Delta

## MODIFIED Requirements

### Requirement: Workspace folders come from the active project

The app SHALL initialize each extension host with the active project's root as its workspace folder, minted as a URI under the host's remote authority whose path is that root's real path. The app SHALL accept a list of folders so that further roots can be supplied later, and SHALL end the host's sessions and initialize it again when the active project changes.

#### Scenario: The active project's root becomes the workspace folder

- **WHEN** an extension host is initialized
- **THEN** its workspace holds one folder whose URI path is the active project's real path

#### Scenario: A file outside the active project has no workspace URI

- **WHEN** an open document lies outside the active project's root
- **THEN** no workspace URI is minted for it and it is not announced to the extension host

#### Scenario: Changing the active project re-initializes the host

- **WHEN** the user selects a different active project
- **THEN** the host's sessions end and it is initialized again with the new project's root as its workspace folder
