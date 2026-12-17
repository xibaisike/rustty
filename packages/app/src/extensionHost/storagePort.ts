/**
 * ttyx's extension storage (change add-browser-extension-host, task 6.6): the
 * values an extension's mementos keep between sessions, per device. A shared
 * value belongs to the extension wherever it runs; a workspace value belongs to
 * the workspace folder the session serves.
 */

import type { StoragePort, UriComponents } from "@ttyx/extension-host";
import { createPersistedStore } from "../settings/persistence";

/** localStorage key for the extension storage values. */
export const EXTENSION_STORAGE_STORAGE_KEY = "ttyx-extension-storage";

type Values = Record<string, unknown>;

interface PersistedStorage {
  readonly shared: Values;
  /** Workspace values, by the root URI they belong to. */
  readonly workspaces: Record<string, Values>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const emptyValues = (): Values => Object.create(null) as Values;

/**
 * A record of stored values. The copy target has no prototype, so a key an
 * extension wrote named `__proto__` stays a key instead of reaching an
 * object's prototype.
 */
function valuesOf(value: unknown): Values | null {
  if (!isRecord(value)) return null;
  const values = emptyValues();
  for (const [key, entry] of Object.entries(value)) values[key] = entry;
  return values;
}

function parse(value: unknown): PersistedStorage | null {
  if (!isRecord(value)) return null;
  const shared = valuesOf(value.shared ?? {});
  if (!shared) return null;
  const workspaces = emptyValues() as Record<string, Values>;
  if (value.workspaces !== undefined) {
    if (!isRecord(value.workspaces)) return null;
    for (const [key, entry] of Object.entries(value.workspaces)) {
      const values = valuesOf(entry);
      // Half a payload would silently drop one workspace's values.
      if (!values) return null;
      workspaces[key] = values;
    }
  }
  return { shared, workspaces };
}

/** The key one workspace's values are stored under. */
const rootKey = (root: UriComponents): string =>
  `${root.scheme}://${root.authority ?? ""}${root.path ?? ""}`;

export interface ExtensionStorageOptions {
  /** The workspace folder URI the extension host was initialized with. */
  readonly root: UriComponents;
}

export function createExtensionStoragePort({
  root,
}: ExtensionStorageOptions): StoragePort {
  const persisted = createPersistedStore<PersistedStorage>({
    key: EXTENSION_STORAGE_STORAGE_KEY,
    version: 1,
    defaults: () => ({
      shared: emptyValues(),
      workspaces: emptyValues() as Record<string, Values>,
    }),
    parse,
  });
  const key = rootKey(root);

  return {
    get(shared, extensionKey) {
      const stored = persisted.get();
      return shared
        ? stored.shared[extensionKey]
        : stored.workspaces[key]?.[extensionKey];
    },
    set(shared, extensionKey, value) {
      const stored = persisted.get();
      if (shared) {
        persisted.set({
          ...stored,
          shared: { ...stored.shared, [extensionKey]: value },
        });
        return;
      }
      persisted.set({
        ...stored,
        workspaces: {
          // Another session may have written another workspace's values since
          // this one started; only this workspace's entry is replaced.
          ...stored.workspaces,
          [key]: {
            ...(stored.workspaces[key] ?? emptyValues()),
            [extensionKey]: value,
          },
        },
      });
    },
  };
}
