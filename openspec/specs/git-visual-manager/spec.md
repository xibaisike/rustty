# git-visual-manager Specification

## Purpose
Provide a secure, session-scoped visual interface for inspecting Git changes, branches, stashes, and file diffs without exposing repositories outside the configured workspace root.

## Requirements

### Requirement: Session-scoped repository access
The system SHALL resolve Git operations from the active terminal session's cwd and SHALL allow access only when the resolved cwd and containing repository are within the configured `file_root`.

#### Scenario: Session cwd resolves to a repository
- **WHEN** an authenticated client requests Git data for a session whose cwd is inside `file_root` and belongs to a Git repository
- **THEN** the system returns repository-relative Git data without exposing host absolute paths

#### Scenario: Session cwd is outside the workspace root
- **WHEN** a client requests Git data for a cwd outside `file_root`
- **THEN** the system rejects the request without opening or inspecting that repository

#### Scenario: Session cwd is not a repository
- **WHEN** a client requests Git data for a valid cwd that is not inside a Git repository
- **THEN** the system returns a stable not-a-repository result that the client can display without treating it as an empty repository

### Requirement: Changes view
The system SHALL provide staged, unstaged, and untracked change entries and SHALL support presenting entries as a flat list or a directory tree.

#### Scenario: Changes are grouped by state
- **WHEN** a repository contains staged, unstaged, and untracked files
- **THEN** the changes response identifies each file's applicable state and provides repository-relative paths

#### Scenario: Changes are shown as a tree
- **WHEN** the client selects tree presentation
- **THEN** the client groups change entries by path segments and preserves each file's Git state

#### Scenario: No changes exist
- **WHEN** the repository working tree and index are clean
- **THEN** the changes view displays an explicit clean state rather than an empty loading state

### Requirement: Branch and commit information
The system SHALL provide local and remote branches with their current commit identifiers and commit counts relative to an appropriate comparison reference when available.

#### Scenario: Branch list is available
- **WHEN** an authenticated client requests branch data for a valid repository
- **THEN** the response identifies local and remote branches, the current branch, and each branch's reachable commit count or an explicit unavailable value

#### Scenario: Branch has no comparison reference
- **WHEN** a branch cannot be compared to a configured upstream or common reference
- **THEN** the response still includes the branch and marks ahead/behind or comparison counts as unavailable

### Requirement: Stash view
The system SHALL list available stash entries with stable identifiers, messages, creation metadata when available, and repository-relative change information for a selected entry.

#### Scenario: Stashes exist
- **WHEN** a repository contains stash entries
- **THEN** the stash view displays entries in newest-first order and allows the client to request the selected entry's diff

#### Scenario: No stashes exist
- **WHEN** a repository has no stash entries
- **THEN** the stash view displays an explicit empty state

#### Scenario: Unsupported stash operation
- **WHEN** a client requests a stash operation not supported by the primary repository implementation
- **THEN** the system uses the approved repository-local fallback if available, otherwise returns a capability error without changing repository state

### Requirement: File diff retrieval
The system SHALL return a structured file diff for a selected changed file or stash entry and SHALL support inline and side-by-side presentation modes in the client.

#### Scenario: Changed file diff is requested
- **WHEN** a client selects a staged, unstaged, untracked, or stashed file
- **THEN** the system returns the file paths, change metadata, and diff content needed to render the selected comparison

#### Scenario: Inline diff is selected
- **WHEN** the client selects inline mode
- **THEN** additions, deletions, context, and hunks are rendered in one ordered stream with clear line-state markers

#### Scenario: Side-by-side diff is selected
- **WHEN** the client selects side-by-side mode
- **THEN** corresponding old and new lines are aligned into separate panes while insertions, deletions, and context remain distinguishable

#### Scenario: Binary or unavailable diff
- **WHEN** a selected file cannot be represented as a text diff
- **THEN** the client displays a binary or unavailable-diff state without corrupting the file contents

### Requirement: Git refresh synchronization
The system SHALL treat Git reads as authoritative and SHALL refresh affected Git views after relevant workspace watcher events, watcher resynchronization signals, session cwd changes, or completed Git operations.

#### Scenario: Workspace event affects repository state
- **WHEN** the workspace watcher reports a relevant create, modify, delete, rename, or resync-required event
- **THEN** the client re-requests authoritative Git data for the active session before displaying the refreshed state

#### Scenario: Session cwd changes
- **WHEN** the active terminal session reports a different cwd
- **THEN** the client discards the previous repository view and requests Git context for the new validated cwd

### Requirement: Git API protection and errors
The system SHALL apply the existing API authentication policy, SHALL reject unsafe paths and symlink escapes, and SHALL return structured errors for unavailable Git support, invalid repositories, failed reads, and fallback failures.

#### Scenario: Unauthenticated Git request
- **WHEN** authentication is configured and a client omits or supplies invalid credentials
- **THEN** the Git request is rejected without repository inspection

#### Scenario: Unsafe repository path
- **WHEN** a client submits an absolute path, traversal component, or symlink path that would escape `file_root`
- **THEN** the request is rejected without exposing the resolved host path

#### Scenario: Git executable is unavailable for fallback
- **WHEN** an unsupported stash operation requires the fallback but no usable Git executable is available
- **THEN** the system returns a stable capability error and leaves the repository unchanged
