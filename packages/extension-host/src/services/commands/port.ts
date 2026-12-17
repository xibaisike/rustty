/**
 * What the command service needs from ttyx: the commands ttyx implements
 * itself, which the extension host may execute by name.
 */

export interface CommandsPort {
  /** The identifiers of the commands ttyx implements. */
  list(): readonly string[];
  /** Runs one of them, with the arguments the caller passed. */
  execute(id: string, args: readonly unknown[]): Promise<unknown>;
}
