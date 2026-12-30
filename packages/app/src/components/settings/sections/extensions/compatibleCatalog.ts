/**
 * The extensions ttyx is known to run, read from `packages/vscode/extension.json`:
 * each kind maps `publisher/name` to the version it was checked at.
 */
import catalog from "@ttyx/vscode/extension.json";

export interface CompatibleExtension {
  /** The identifier the gallery installs by: `publisher.name`. */
  readonly id: string;
  readonly publisher: string;
  readonly name: string;
  /** The kind the catalog lists it under, as the file names it. */
  readonly kind: string;
  /** The version range the catalog declares. */
  readonly version: string;
}

export const compatibleExtensions: readonly CompatibleExtension[] =
  Object.entries(catalog).flatMap(([kind, entries]) =>
    Object.entries(entries).flatMap(([key, entry]) => {
      const slash = key.indexOf("/");
      if (slash <= 0 || slash === key.length - 1) return [];
      const publisher = key.slice(0, slash);
      const name = key.slice(slash + 1);
      return [
        {
          id: `${publisher}.${name}`,
          publisher,
          name,
          kind,
          version: entry.version,
        },
      ];
    }),
  );
