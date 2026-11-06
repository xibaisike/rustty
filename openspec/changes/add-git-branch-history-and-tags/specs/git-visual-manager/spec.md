# Spec Delta

## ADDED Requirements

### Requirement: Branch history browsing
The system SHALL let a client expand any listed branch into a newest-first, paged commit list and expand each commit into its changed files; selecting a commit file SHALL present the diff between the commit and its first parent.

#### Scenario: Branch expands to commits
- **WHEN** a client expands a local or remote branch
- **THEN** the view requests the first page of commits for that ref and renders each entry with its short identifier, summary line, author, and commit time

#### Scenario: Commit expands to changed files
- **WHEN** a client expands a commit in the history list
- **THEN** the view lists that commit's changed files with repository-relative paths and per-file change status, without mutation affordances

#### Scenario: Commit file diff is requested
- **WHEN** a client selects a changed file inside an expanded commit
- **THEN** the client presents the structured diff between the commit and its first parent for that file

#### Scenario: More history is available
- **WHEN** a commit-list response reports further history beyond the returned page
- **THEN** the view offers an explicit load-more control that appends the next page to the current list and disappears when no history remains

### Requirement: Commit listing API
The system SHALL provide a session-scoped commit listing for a named ref that returns newest-first commit entries (identifier, summary, author, commit time), pages via a stable commit cursor with a truncation flag, and bounds every walk.

#### Scenario: First page of a ref
- **WHEN** an authenticated client requests commits for a valid branch or tag ref
- **THEN** the response contains up to the requested limit of newest-first commits identifying each commit and marking whether further history remains

#### Scenario: Cursor continues the walk
- **WHEN** a client repeats the request with the cursor from a previous page
- **THEN** the response resumes strictly after the cursor commit without repeating or reordering earlier entries, even if the ref's tip moved between requests

#### Scenario: Ref cannot be resolved
- **WHEN** a client requests commits for a ref that does not resolve to a commit
- **THEN** the system returns a structured error and no commit data

#### Scenario: Walk remains bounded
- **WHEN** a requested page cannot be produced within the traversal budget
- **THEN** the system stops at the budget rather than walking unbounded history

### Requirement: Commit diff source
The system SHALL return a structured file diff comparing a commit against its first parent for a file changed in that commit.

#### Scenario: Diff against first parent
- **WHEN** a client requests a file diff identifying a commit and a path changed in that commit
- **THEN** the system returns the paths, change metadata, and diff content for the commit-versus-first-parent comparison subject to existing diff size and binary limits

#### Scenario: Merge commit
- **WHEN** the identified commit has multiple parents
- **THEN** the comparison is against the first parent only

#### Scenario: Root commit
- **WHEN** the identified commit has no parent
- **THEN** the comparison treats every file as newly added

### Requirement: Tag view and listing
The system SHALL list session-scoped tags with their target commit identifiers and annotated messages when present, SHALL let a client expand a tag into its commit history exactly as a branch expands, and SHALL show an explicit empty state when no tags exist.

#### Scenario: Tags exist
- **WHEN** a repository contains tags
- **THEN** the tag view lists each tag with its name and target object identifier, plus the annotated message when the tag's final target is a commit that carries one (non-commit targets list with no message)

#### Scenario: Tag expands to commits
- **WHEN** a client expands a tag
- **THEN** the view shows the same paged commit list a branch expansion produces, walking from the tag's target commit

#### Scenario: No tags exist
- **WHEN** a repository has no tags
- **THEN** the tag view displays an explicit empty state rather than an empty loading state

### Requirement: Branch operations
The system SHALL create and switch branches for a session-scoped repository through the approved repository-local executable fallback, SHALL reject invalid requests before invocation, SHALL leave the repository unchanged on failure while surfacing the error, and SHALL treat refreshed Git data as the result of every completed operation.

#### Scenario: Branch is created
- **WHEN** a client creates a branch with a valid name at the current head or a supplied start point
- **THEN** the new branch appears in the branch list and is checked out (creation switches onto the new branch, matching the GitLens-style create-branch flow)

#### Scenario: Branch is switched
- **WHEN** a client switches to another local branch and the operation succeeds
- **THEN** the repository context reflects the new checked-out branch and affected Git views refresh

#### Scenario: Switch is refused by the working tree
- **WHEN** the executable refuses a switch because local changes would be overwritten
- **THEN** the refusal message is surfaced to the client and the repository state is unchanged

#### Scenario: Branch request is invalid
- **WHEN** a create or switch request carries an empty or malformed branch name
- **THEN** the request is rejected before the executable is invoked

#### Scenario: Git executable is unavailable for the operation
- **WHEN** a branch operation requires the fallback but no usable Git executable is available
- **THEN** the system returns a stable capability error and leaves the repository unchanged

### Requirement: Current branch indication
The system SHALL mark the checked-out branch with a persistent visual indicator that is distinct from and unaffected by transient row selection.

#### Scenario: Current branch is marked
- **WHEN** the branch list renders
- **THEN** the checked-out branch carries a persistent highlight and label identifying it as current

#### Scenario: Selection does not move the marker
- **WHEN** the user selects a different branch row
- **THEN** the persistent current-branch indicator remains on the checked-out branch

#### Scenario: Detached head
- **WHEN** the repository is in a detached head state
- **THEN** no branch carries the current indicator and the detached state remains explicit in the view
