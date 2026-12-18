/**
 * What the storage service needs from ttyx: the values an extension keeps
 * between sessions.
 */

export interface StoragePort {
  /** The value stored for an extension, or undefined when it stored none. */
  get(shared: boolean, key: string): unknown;
  set(shared: boolean, key: string, value: unknown): void;
}
