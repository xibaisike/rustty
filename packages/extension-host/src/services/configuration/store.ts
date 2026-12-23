import type {
  ConfigurationInitInput,
  ConfigurationValues,
} from "../../initialization/configuration.js";
import { type UriComponents, uriKey } from "../../uri.js";

/** The protocol's `ConfigurationTarget` values. */
const APPLICATION = 1;
const USER = 2;
const LOCAL = 3;
const REMOTE = 4;
const WORKSPACE = 5;
const WORKSPACE_FOLDER = 6;
const DEFAULT = 7;
const MEMORY = 8;

const OVERRIDE_IDENTIFIER = /\[([^\]]+)\]/g;
const OVERRIDE_PROPERTY = /^(\[[^\]]+\])+$/;

type Values = Record<string, unknown>;

interface Folder {
  readonly uri: UriComponents;
  values: Values;
}

/** What a write changed, as the extension host's change event names it. */
export interface ConfigurationChange {
  readonly keys: readonly string[];
  readonly overrides: readonly (readonly [string, readonly string[]])[];
}

/** Where a change came from: an extension's write, or a replace from outside. */
export type ConfigurationChangeSource = "write" | "external";

export interface ConfigurationChangeEvent {
  readonly source: ConfigurationChangeSource;
  readonly change: ConfigurationChange;
}

/** One write an extension asks for. */
export interface ConfigurationWrite {
  /** The protocol's `ConfigurationTarget`, or null when the call names none. */
  readonly target: number | null;
  readonly key: string;
  readonly value?: unknown;
  /** The language or scheme the value is written under, when it is scoped. */
  readonly overrideIdentifier?: string | null;
  readonly resource?: UriComponents | null;
}

export interface ConfigurationStoreOptions {
  /** The values the layers start with. */
  readonly initial?: ConfigurationInitInput;
  /**
   * Whether the session serves a workspace: a write that names no target
   * lands in the workspace when it does, and in the user's settings when it
   * does not.
   */
  readonly hasWorkspace?: boolean;
}

const empty = (): Values => Object.create(null) as Values;

const isRecord = (value: unknown): value is Values =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const copy = (values: ConfigurationValues | undefined): Values => {
  const next = empty();
  for (const [key, value] of Object.entries(values ?? {})) next[key] = value;
  return next;
};

const same = (left: unknown, right: unknown): boolean =>
  JSON.stringify(left ?? null) === JSON.stringify(right ?? null);

function identifiersOf(key: string): string[] {
  const identifiers: string[] = [];
  for (const match of key.matchAll(OVERRIDE_IDENTIFIER)) {
    const identifier = match[1].trim();
    if (identifier && !identifiers.includes(identifier))
      identifiers.push(identifier);
  }
  return identifiers;
}

function bucketOf(values: Values, key: string): Values {
  const existing = values[key];
  return isRecord(existing) ? { ...existing } : empty();
}

function setValue(
  values: Values,
  key: string,
  value: unknown,
  override: string | null,
): void {
  if (override === null) {
    values[key] = value;
    return;
  }
  const bucketKey = `[${override}]`;
  const bucket = bucketOf(values, bucketKey);
  bucket[key] = value;
  values[bucketKey] = bucket;
}

function removeValue(
  values: Values,
  key: string,
  override: string | null,
): void {
  if (override === null) {
    delete values[key];
    return;
  }
  const bucketKey = `[${override}]`;
  if (!isRecord(values[bucketKey])) return;
  const bucket = bucketOf(values, bucketKey);
  delete bucket[key];
  if (Object.keys(bucket).length === 0) delete values[bucketKey];
  else values[bucketKey] = bucket;
}

/** The keys and override entries two layers differ by. */
function diffLayer(
  before: ConfigurationValues,
  after: ConfigurationValues,
  keys: string[],
  overrides: [string, string[]][],
): void {
  const plain = new Set(
    [...Object.keys(before), ...Object.keys(after)].filter(
      (key) => !OVERRIDE_PROPERTY.test(key),
    ),
  );
  for (const key of plain) {
    if (!same(before[key], after[key])) keys.push(key);
  }
  const buckets = new Set(
    [...Object.keys(before), ...Object.keys(after)].filter((key) =>
      OVERRIDE_PROPERTY.test(key),
    ),
  );
  for (const bucketKey of buckets) {
    const from = isRecord(before[bucketKey])
      ? (before[bucketKey] as Values)
      : {};
    const to = isRecord(after[bucketKey]) ? (after[bucketKey] as Values) : {};
    const changed = [
      ...new Set([...Object.keys(from), ...Object.keys(to)]),
    ].filter((key) => !same(from[key], to[key]));
    if (changed.length === 0) continue;
    for (const identifier of identifiersOf(bucketKey)) {
      overrides.push([identifier, changed]);
    }
  }
}

/**
 * The configuration an extension host reads from and writes to: one set of
 * values per layer, authored as the initialization data the extension host
 * parses. Writes name the layer the protocol's target stands for; the default
 * and memory targets are refused, because the extension host answers reads
 * from neither the contributed defaults nor a memory layer this host has.
 */
export class ConfigurationStore {
  #defaults: Values;
  #policy: Values;
  #application: Values;
  #userLocal: Values;
  #userRemote: Values;
  #workspace: Values;
  #folders: Folder[];
  #configurationScopes: readonly (readonly [string, number])[];
  #hasWorkspace: boolean;
  #listeners = new Set<(event: ConfigurationChangeEvent) => void>();

  constructor({
    initial = {},
    hasWorkspace = true,
  }: ConfigurationStoreOptions = {}) {
    this.#defaults = copy(initial.defaults);
    this.#policy = copy(initial.policy);
    this.#application = copy(initial.application);
    this.#userLocal = copy(initial.userLocal);
    this.#userRemote = copy(initial.userRemote);
    this.#workspace = copy(initial.workspace);
    this.#folders = (initial.folders ?? []).map((folder) => ({
      uri: folder.uri,
      values: copy(folder.values),
    }));
    this.#configurationScopes = initial.configurationScopes ?? [];
    this.#hasWorkspace = hasWorkspace;
  }

  /** The layers, as the initialization data is authored from them. */
  snapshot(): ConfigurationInitInput {
    return {
      defaults: { ...this.#defaults },
      policy: { ...this.#policy },
      application: { ...this.#application },
      userLocal: { ...this.#userLocal },
      userRemote: { ...this.#userRemote },
      workspace: { ...this.#workspace },
      folders: this.#folders.map((folder) => ({
        uri: folder.uri,
        values: { ...folder.values },
      })),
      configurationScopes: this.#configurationScopes,
    };
  }

  update(write: ConfigurationWrite): ConfigurationChange {
    const { key, value } = write;
    const override = overrideOf(write);
    const values = this.#layerOf(write);
    checkKey(key);
    setValue(values, key, value, override);
    return this.#emit("write", changeOf(key, override));
  }

  remove(write: ConfigurationWrite): ConfigurationChange {
    const { key } = write;
    const override = overrideOf(write);
    const values = this.#layerOf(write);
    checkKey(key);
    removeValue(values, key, override);
    return this.#emit("write", changeOf(key, override));
  }

  /**
   * Replaces the layers with values from outside the extension host — the
   * user editing ttyx's own settings — and reports what changed.
   */
  replace(input: ConfigurationInitInput): ConfigurationChange {
    const before = this.snapshot();
    this.#defaults = copy(input.defaults);
    this.#policy = copy(input.policy);
    this.#application = copy(input.application);
    this.#userLocal = copy(input.userLocal);
    this.#userRemote = copy(input.userRemote);
    this.#workspace = copy(input.workspace);
    this.#folders = (input.folders ?? []).map((folder) => ({
      uri: folder.uri,
      values: copy(folder.values),
    }));
    this.#configurationScopes = input.configurationScopes ?? [];
    const after = this.snapshot();
    const keys: string[] = [];
    const overrides: [string, string[]][] = [];
    diffLayer(before.defaults ?? {}, after.defaults ?? {}, keys, overrides);
    diffLayer(before.policy ?? {}, after.policy ?? {}, keys, overrides);
    diffLayer(
      before.application ?? {},
      after.application ?? {},
      keys,
      overrides,
    );
    diffLayer(before.userLocal ?? {}, after.userLocal ?? {}, keys, overrides);
    diffLayer(before.userRemote ?? {}, after.userRemote ?? {}, keys, overrides);
    diffLayer(before.workspace ?? {}, after.workspace ?? {}, keys, overrides);
    const foldersBefore = new Map(
      (before.folders ?? []).map((folder) => [
        uriKey(folder.uri),
        folder.values ?? {},
      ]),
    );
    for (const folder of after.folders ?? []) {
      diffLayer(
        foldersBefore.get(uriKey(folder.uri)) ?? {},
        folder.values ?? {},
        keys,
        overrides,
      );
    }
    const change: ConfigurationChange = {
      keys: [...new Set(keys)],
      overrides,
    };
    if (change.keys.length === 0 && change.overrides.length === 0) {
      return change;
    }
    return this.#emit("external", change);
  }

  /** Subscribes to every change, whichever side of the host made it. */
  subscribe(listener: (event: ConfigurationChangeEvent) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  #emit(
    source: ConfigurationChangeSource,
    change: ConfigurationChange,
  ): ConfigurationChange {
    for (const listener of [...this.#listeners]) listener({ source, change });
    return change;
  }

  #folderFor(resource: UriComponents | null | undefined): Folder | null {
    if (!resource) return null;
    const key = uriKey(resource);
    return this.#folders.find((folder) => uriKey(folder.uri) === key) ?? null;
  }

  #layerOf(write: ConfigurationWrite): Values {
    const { target, resource } = write;
    if (target === null || target === undefined) {
      const folder = this.#folderFor(resource);
      if (folder) return folder.values;
      return this.#hasWorkspace ? this.#workspace : this.#userLocal;
    }
    switch (target) {
      case APPLICATION:
        return this.#application;
      case USER:
      case LOCAL:
        return this.#userLocal;
      case REMOTE:
        return this.#userRemote;
      case WORKSPACE:
        return this.#workspace;
      case WORKSPACE_FOLDER: {
        const folder = this.#folderFor(resource);
        if (!folder) {
          throw new Error(
            "the call names no workspace folder to write configuration into",
          );
        }
        return folder.values;
      }
      case DEFAULT:
        throw new Error(
          "the host does not write the DEFAULT configuration target; defaults come from the extensions that contribute them",
        );
      case MEMORY:
        throw new Error(
          "the host does not write the MEMORY configuration target; the extension host reads no memory layer back",
        );
      default:
        throw new Error(
          `the call names an unknown configuration target ${target}`,
        );
    }
  }
}

function checkKey(key: unknown): asserts key is string {
  if (typeof key !== "string" || key === "") {
    throw new Error("the call names no configuration key");
  }
  if (OVERRIDE_PROPERTY.test(key)) {
    throw new Error(
      `the host writes ${key} as a setting, not as an override block`,
    );
  }
}

function overrideOf(write: ConfigurationWrite): string | null {
  const identifier = write.overrideIdentifier;
  return typeof identifier === "string" && identifier !== ""
    ? identifier
    : null;
}

function changeOf(key: string, override: string | null): ConfigurationChange {
  return override === null
    ? { keys: [key], overrides: [] }
    : { keys: [], overrides: [[override, [key]]] };
}
