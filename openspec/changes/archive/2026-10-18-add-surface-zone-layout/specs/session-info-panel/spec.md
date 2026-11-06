# Spec Delta

## MODIFIED Requirements

### Requirement: Info panel registration
The shell SHALL register an Info surface defaulting to the right zone, labelled "Info", as the workspace's default surface so the right zone opens with it when no persisted zone state exists.

#### Scenario: Info is the right rail's default
- **WHEN** the app starts without persisted right-side zone state
- **THEN** the right zone opens with the Info surface active

### Requirement: Active session tracking
The Info panel SHALL display the context of the terminal session that currently has user focus, SHALL update when the active session changes, and SHALL show an explicit empty state when no terminal session is active.

#### Scenario: Switching terminals switches context
- **WHEN** the user activates a different terminal in the work area
- **THEN** the Info panel re-renders its rows from the newly active session's metadata

#### Scenario: No active session
- **WHEN** no terminal session is active (for example only a file editor has focus)
- **THEN** the Info panel shows a "no active session" placeholder instead of stale rows
