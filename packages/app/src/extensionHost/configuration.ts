/**
 * ttyx's configuration model for the settings extensions read and write
 * (change add-browser-extension-host, task 6.2). The extension host's store
 * lives for one session; this module is what makes its values ttyx's own: the
 * layers the user and the extensions wrote are persisted per device, and each
 * workspace's own layer is kept apart from every other workspace's.
 *
 * The defaults and the policy layer are not persisted — they come from the
 * extensions that contribute them and from the operator — so a session starts
 * from the values the installed extensions declare plus whatever was written
 * here before.
 */

import {
  ConfigurationStore,
  type ConfigurationValues,
  type UriComponents,
} from "@ttyx/extension-host";
import { createPersistedStore } from "../settings/persistence";

/** localStorage key for the extension configuration values. */
export const EXTENSION_CONFIGURATION_STORAGE_KEY =
  "ttyx-extension-configuration";

type Values = Record<string, unknown>;

interface PersistedFolder {
  readonly uri: UriComponents;
  readonly values: Values;
}

interface PersistedWorkspace {
  readonly workspace: Values;
  readonly folders: readonly PersistedFolder[];
}

interface PersistedConfiguration {
  readonly application: Values;
  readonly userLocal: Values;
  readonly userRemote: Values;
  /** Workspace layer and folder layers, by the root URI they belong to. */
  readonly workspaces: Record<string, PersistedWorkspace>;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const emptyValues = (): Values => Object.create(null) as Values;

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";

/**
 * A layer of values. The copy target has no prototype, so a key an extension
 * wrote named `__proto__` stays a key instead of reaching an object's
 * prototype.
 */
function valuesOf(value: unknown): Values | null {
  if (!isRecord(value)) return null;
  const values = emptyValues();
  for (const [key, entry] of Object.entries(value)) values[key] = entry;
  return values;
}

function folderOf(value: unknown): PersistedFolder | null {
  if (!isRecord(value) || !isRecord(value.uri)) return null;
  if (typeof value.uri.scheme !== "string") return null;
  const values = valuesOf(value.values ?? {});
  if (!values) return null;
  return {
    uri: {
      $mid: 1,
      scheme: value.uri.scheme,
      authority: text(value.uri.authority),
      path: text(value.uri.path),
      query: text(value.uri.query),
      fragment: text(value.uri.fragment),
    },
    values,
  };
}

function workspaceOf(value: unknown): PersistedWorkspace | null {
  if (!isRecord(value)) return null;
  const workspace = valuesOf(value.workspace ?? {});
  if (!workspace) return null;
  if (value.folders !== undefined && !Array.isArray(value.folders)) return null;
  const folders: PersistedFolder[] = [];
  for (const folder of value.folders ?? []) {
    const parsed = folderOf(folder);
    if (!parsed) return null;
    folders.push(parsed);
  }
  return { workspace, folders };
}

function parse(value: unknown): PersistedConfiguration | null {
  if (!isRecord(value)) return null;
  const application = valuesOf(value.application ?? {});
  const userLocal = valuesOf(value.userLocal ?? {});
  const userRemote = valuesOf(value.userRemote ?? {});
  if (!application || !userLocal || !userRemote) return null;
  const workspaces = emptyValues() as Record<string, PersistedWorkspace>;
  if (value.workspaces !== undefined) {
    if (!isRecord(value.workspaces)) return null;
    for (const [key, entry] of Object.entries(value.workspaces)) {
      const workspace = workspaceOf(entry);
      // Half a payload would silently drop one workspace's settings.
      if (!workspace) return null;
      workspaces[key] = workspace;
    }
  }
  return { application, userLocal, userRemote, workspaces };
}

/** The key one workspace's own layers are stored under. */
const rootKey = (root: UriComponents): string =>
  `${root.scheme}://${root.authority ?? ""}${root.path ?? ""}`;

export interface ExtensionConfigurationOptions {
  /** The workspace folder URI the extension host was initialized with. */
  readonly root: UriComponents;
  /** The defaults the installed extensions contribute. */
  readonly defaults?: ConfigurationValues;
  /** The values the operator pins; no extension write reaches them. */
  readonly policy?: ConfigurationValues;
  /** Whether a write that names no target lands in the workspace layer. */
  readonly hasWorkspace?: boolean;
}

export interface ExtensionConfiguration {
  /** The store the extension host's configuration service answers from. */
  readonly store: ConfigurationStore;
  /** Stops persisting what the extension host writes. */
  dispose(): void;
}

export function createExtensionConfiguration({
  root,
  defaults,
  policy,
  hasWorkspace = true,
}: ExtensionConfigurationOptions): ExtensionConfiguration {
  const persisted = createPersistedStore<PersistedConfiguration>({
    key: EXTENSION_CONFIGURATION_STORAGE_KEY,
    version: 1,
    defaults: () => ({
      application: emptyValues(),
      userLocal: emptyValues(),
      userRemote: emptyValues(),
      workspaces: emptyValues() as Record<string, PersistedWorkspace>,
    }),
    parse,
  });
  const key = rootKey(root);
  const stored = persisted.get();
  const workspace = stored.workspaces[key];
  // A folder the session serves must exist as a layer even when nothing was
  // ever written into it, or a write that names it has nowhere to land.
  const folders = [...(workspace?.folders ?? [])];
  if (!folders.some((folder) => rootKey(folder.uri) === key)) {
    folders.push({ uri: root, values: emptyValues() });
  }

  const store = new ConfigurationStore({
    hasWorkspace,
    initial: {
      defaults,
      policy,
      application: stored.application,
      userLocal: stored.userLocal,
      userRemote: stored.userRemote,
      workspace: workspace?.workspace ?? {},
      folders,
    },
  });

  const unsubscribe = store.subscribe(() => {
    const snapshot = store.snapshot();
    persisted.set({
      application: snapshot.application ?? {},
      userLocal: snapshot.userLocal ?? {},
      userRemote: snapshot.userRemote ?? {},
      workspaces: {
        // Another session may have written another workspace's layers since
        // this one started; only this workspace's entry is replaced.
        ...persisted.get().workspaces,
        [key]: {
          workspace: snapshot.workspace ?? {},
          folders: (snapshot.folders ?? []).map((folder) => ({
            uri: folder.uri,
            values: folder.values ?? {},
          })),
        },
      },
    });
  });

  return { store, dispose: unsubscribe };
}
