/**
 * What the command service needs from ttyx: the commands ttyx implements
 * itself, which the extension host may execute by name.
 */

export interface CommandsPort {
  /** The identifiers of the commands ttyx implements. */
  list(): readonly string[];
  /**
   * Whether ttyx implements the command named, for a command `list` does not
   * name: the editor actions of the app's editors, for instance, which depend
   * on what is mounted and are not worth listing.
   */
  supports?(id: string): boolean;
  /** Runs one of them, with the arguments the caller passed. */
  execute(id: string, args: readonly unknown[]): Promise<unknown>;
}
