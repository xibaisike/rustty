/**
 * What the workspace service needs from ttyx: whether the workspace holds a
 * file an extension's activation event asks about.
 */
export interface WorkspacePort {
  /**
   * Whether any file under the folders matches one of the include patterns.
   * A pattern is matched against the path of a file relative to the folder
   * that holds it, the way a search's include pattern is, and a folder is a
   * workspace-relative path — `""` for the workspace folder itself.
   */
  checkExists(
    folders: readonly string[],
    includes: readonly string[],
  ): Promise<boolean>;
}
