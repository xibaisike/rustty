# Spec Delta

## ADDED Requirements

### Requirement: Folder context menu

Right-clicking a directory row in the file explorer tree SHALL open a context menu offering, in order: New File, New Folder, New Notebook, Open With..., Copy Path, Find in Folder..., Rename, and Delete Permanently. Delete Permanently SHALL be styled as destructive. File rows keep their existing actions, and sentinel rows (load-more, error) keep their single existing action; neither gains the folder menu.

#### Scenario: Right-clicking a folder shows every action
- **WHEN** the user right-clicks a directory row that is not a sentinel
- **THEN** a context menu opens listing New File, New Folder, New Notebook, Open With..., Copy Path, Find in Folder..., Rename, and Delete Permanently, with Delete Permanently marked destructive

#### Scenario: File rows keep their own menu
- **WHEN** the user right-clicks a file row
- **THEN** the menu shows the file actions (Open, Open as notebook for markdown, Download) and none of the folder-only creation actions

### Requirement: Inline file and folder creation

Choosing New File or New Folder on a directory SHALL expand that directory and show an inline name-input row inside it. The input SHALL start focused with its suggested name selected. Enter SHALL commit creation through the workspace file API, Escape or losing focus SHALL cancel without creating anything, and a rejected name (conflict or invalid) SHALL keep the input row open and show the rejection reason on it. A committed creation SHALL refresh the directory and select the new entry.

#### Scenario: Create a file inline
- **WHEN** the user chooses New File on a folder, types `notes.md`, and presses Enter
- **THEN** an empty `notes.md` is created inside that folder, the tree refreshes, and the new file is selected

#### Scenario: Create a folder inline
- **WHEN** the user chooses New Folder on a folder, types `docs`, and presses Enter
- **THEN** an empty directory `docs` is created inside that folder and selected in the refreshed tree

#### Scenario: Cancel creation
- **WHEN** the inline input row is open and the user presses Escape or moves focus away
- **THEN** the row disappears and nothing is created

#### Scenario: Conflicting name re-opens with the error
- **WHEN** the user commits a name that already exists in the target folder
- **THEN** no entry is created or overwritten, the input row stays open, and it shows the conflict error

### Requirement: Inline rename

Choosing Rename on a directory SHALL replace that row with an inline name-input pre-filled with its current name, selected for immediate typing. Enter SHALL rename the directory within its parent through the workspace file API; Escape or losing focus SHALL cancel. After a successful rename the tree refreshes, and expansion and selection follow the new path.

#### Scenario: Rename a folder
- **WHEN** the user chooses Rename on `docs`, types `documentation`, and presses Enter
- **THEN** the directory is renamed in place, the tree shows `documentation` selected, and its children remain expanded as before

#### Scenario: Rename to an existing name fails visibly
- **WHEN** the user commits a name already used by a sibling entry, or another invalid name
- **THEN** nothing is renamed and the input row stays open showing the rejection reason

### Requirement: Permanent deletion with confirmation

Choosing Delete Permanently SHALL first ask for confirmation naming the folder and stating that the folder and everything inside it are deleted permanently. Confirming SHALL delete the whole subtree through the workspace file API, refresh the parent directory, drop the deleted subtree from expansion state, and move the selection off any deleted path. Declining SHALL change nothing.

#### Scenario: Confirmed delete removes the subtree
- **WHEN** the user confirms Delete Permanently on a folder containing files and subfolders
- **THEN** the folder and all of its contents are deleted on the server, the parent directory refreshes without the folder, and no expanded or selected state points into the deleted subtree

#### Scenario: Declined delete changes nothing
- **WHEN** the user cancels the delete confirmation
- **THEN** no request is made and the tree is unchanged

### Requirement: Open a terminal at a folder

Choosing Open With... on a directory SHALL create a new terminal session whose shell starts in that directory and SHALL show that session's terminal in the center host, joining the session strip like any newly created terminal. A failure to create the session SHALL be surfaced without leaving a broken session behind.

#### Scenario: Terminal opens in the folder
- **WHEN** the user chooses Open With... on a folder
- **THEN** a new terminal session appears whose working directory is that folder, and its terminal is shown in the center host

### Requirement: Copy a folder's absolute path

Choosing Copy Path SHALL write the folder's absolute filesystem path — the workspace root joined with the row's workspace-relative path — to the system clipboard. When no workspace root is known, the workspace-relative path is copied instead.

#### Scenario: Absolute path lands on the clipboard
- **WHEN** the workspace root is `/srv/project` and the user chooses Copy Path on the folder `src/app`
- **THEN** the clipboard contains `/srv/project/src/app`

### Requirement: Find-in-folder search handoff

Choosing Find in Folder... SHALL activate the filename search surface and pre-fill its folder scope with the chosen directory, so the next search runs beneath that folder. A scope the user later edits or clears SHALL behave exactly like a manually typed scope.

#### Scenario: Search panel opens scoped to the folder
- **WHEN** the user chooses Find in Folder... on `src/app`
- **THEN** the search panel becomes the active surface and its folder scope field reads `src/app`
