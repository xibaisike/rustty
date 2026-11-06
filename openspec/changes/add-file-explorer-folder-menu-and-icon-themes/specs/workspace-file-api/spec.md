# Spec Delta

## ADDED Requirements

### Requirement: Directory creation

The file API SHALL provide a directory-creation endpoint that creates a directory at a workspace-relative path, including missing intermediate directories beneath the workspace root. A path whose final component already exists SHALL fail as a conflict without touching the existing entry, and the endpoint SHALL follow the API's containment discipline and structured errors. A successful response SHALL report the created workspace-relative path.

#### Scenario: A new directory is created
- **WHEN** a directory-creation request names `docs/plans` and neither component exists
- **THEN** the server creates both directories under the workspace root and responds with the created relative path

#### Scenario: An existing target is a conflict
- **WHEN** a directory-creation request names a path that already exists as a file or directory
- **THEN** the request fails with a conflict error and the existing entry is unchanged

#### Scenario: Traversal is rejected
- **WHEN** a directory-creation request names a path containing `..`, a leading `/`, or an encoded traversal
- **THEN** the request fails with a structured invalid-path error and nothing is created

### Requirement: Path rename

The file API SHALL provide a rename endpoint that moves a file or directory from one workspace-relative path to another, atomically, carrying a renamed directory's whole subtree with it. Both the source and the destination SHALL pass the API's containment and symlink discipline. A missing source SHALL fail as not-found; a destination that already exists SHALL fail as a conflict; neither failure SHALL modify the workspace. A successful response SHALL report the new workspace-relative path.

#### Scenario: A directory is renamed
- **WHEN** a rename request moves `docs` to `documentation`
- **THEN** the directory and all of its contents are reachable at the new path, the old path no longer exists, and the response reports `documentation`

#### Scenario: A file is moved between folders
- **WHEN** a rename request moves `src/a.txt` to `lib/a.txt`
- **THEN** the file's content is unchanged at the new path and the old path no longer exists

#### Scenario: An occupied destination is a conflict
- **WHEN** a rename request's destination path already exists
- **THEN** the request fails with a conflict error and both the source and the destination are unchanged

### Requirement: Recursive directory deletion

The file API's delete endpoint SHALL accept an opt-in recursive mode that deletes a directory and everything beneath it without following symbolic links. Without the opt-in, the endpoint's behavior is unchanged: directories are rejected and only regular files are deleted. The endpoint SHALL keep the existing containment discipline, report a missing path as not-found, and respond with the deleted workspace-relative path.

#### Scenario: A directory is deleted recursively
- **WHEN** a recursive delete request names a folder containing files and subfolders
- **THEN** the whole subtree is removed and the response reports the folder's relative path

#### Scenario: A directory without the opt-in is still rejected
- **WHEN** a delete request without the recursive flag names a directory
- **THEN** the request fails with the structured not-a-file error and the directory is unchanged

#### Scenario: A symlink inside the subtree is not followed
- **WHEN** the deleted subtree contains a symbolic link to a directory outside it
- **THEN** the link itself is removed and the outside target keeps all of its contents
