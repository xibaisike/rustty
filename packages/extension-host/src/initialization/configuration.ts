import { asObject } from "@ttyx/vscode-protocol";
import type { UriComponents } from "../uri.js";

const OVERRIDE_IDENTIFIER = /\[([^\]]+)\]/g;
const OVERRIDE_PROPERTY = /^(\[[^\]]+\])+$/;

export interface ConfigurationOverride {
  readonly identifiers: string[];
  readonly keys: string[];
  readonly contents: Record<string, unknown>;
}

/** The already parsed model the extension host builds its configuration from. */
export interface ConfigurationModel {
  readonly contents: Record<string, unknown>;
  readonly keys: string[];
  readonly overrides: ConfigurationOverride[];
  readonly raw: undefined;
}

export type ConfigurationValues = Readonly<Record<string, unknown>>;

function addToValueTree(
  root: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  const segments = key.split(".");
  const last = segments.pop();
  let current: Record<string, unknown> = root;
  for (const segment of segments) {
    const next = current[segment];
    if (next === undefined) {
      current[segment] = Object.create(null) as Record<string, unknown>;
      current = current[segment] as Record<string, unknown>;
      continue;
    }
    if (next === null || typeof next !== "object") return;
    current = next as Record<string, unknown>;
  }
  if (current && typeof current === "object") current[last as string] = value;
}

function valuesTree(properties: ConfigurationValues): Record<string, unknown> {
  const root = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(properties)) {
    addToValueTree(root, key, value);
  }
  return root;
}

export function configurationModel(
  raw: ConfigurationValues,
): ConfigurationModel {
  const keys = Object.keys(raw);
  const overrides: ConfigurationOverride[] = [];
  for (const key of keys) {
    if (!OVERRIDE_PROPERTY.test(key)) continue;
    const value = raw[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const identifiers: string[] = [];
    for (const match of key.matchAll(OVERRIDE_IDENTIFIER)) {
      const identifier = match[1].trim();
      if (identifier && !identifiers.includes(identifier))
        identifiers.push(identifier);
    }
    overrides.push({
      identifiers,
      keys: Object.keys(value),
      contents: valuesTree(value as Record<string, unknown>),
    });
  }
  return { contents: valuesTree(raw), keys, overrides, raw: undefined };
}

export function emptyConfigurationModel(): ConfigurationModel {
  return { contents: {}, keys: [], overrides: [], raw: undefined };
}

/** The default value of every setting an installed extension contributes. */
export function contributedDefaults(
  extensions: readonly unknown[],
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const extension of extensions) {
    const contributes = asObject(extension)?.contributes as
      | { configuration?: unknown }
      | undefined;
    const contributed = contributes?.configuration;
    const entries = Array.isArray(contributed)
      ? contributed
      : contributed
        ? [contributed]
        : [];
    for (const entry of entries) {
      const properties = (entry as { properties?: unknown } | null | undefined)
        ?.properties;
      if (!properties || typeof properties !== "object") continue;
      for (const [key, property] of Object.entries(properties)) {
        if (property && Object.hasOwn(property, "default"))
          defaults[key] = (property as { default: unknown }).default;
      }
    }
  }
  return defaults;
}

export interface ConfigurationInitInput {
  readonly defaults?: ConfigurationValues;
  readonly policy?: ConfigurationValues;
  readonly application?: ConfigurationValues;
  readonly userLocal?: ConfigurationValues;
  readonly userRemote?: ConfigurationValues;
  readonly workspace?: ConfigurationValues;
  readonly folders?: readonly {
    readonly uri: UriComponents;
    readonly values?: ConfigurationValues;
  }[];
  readonly configurationScopes?: readonly (readonly [string, number])[];
}

/** What `$initializeConfiguration` is handed. */
export interface ConfigurationInitData {
  readonly defaults: ConfigurationModel;
  readonly policy: ConfigurationModel;
  readonly application: ConfigurationModel;
  readonly userLocal: ConfigurationModel;
  readonly userRemote: ConfigurationModel;
  readonly workspace: ConfigurationModel;
  readonly folders: readonly (readonly [UriComponents, ConfigurationModel])[];
  readonly configurationScopes: readonly (readonly [string, number])[];
}

export function authorConfigurationInit(
  input: ConfigurationInitInput = {},
): ConfigurationInitData {
  return {
    defaults: configurationModel(input.defaults ?? {}),
    policy: configurationModel(input.policy ?? {}),
    application: configurationModel(input.application ?? {}),
    userLocal: configurationModel(input.userLocal ?? {}),
    userRemote: configurationModel(input.userRemote ?? {}),
    workspace: configurationModel(input.workspace ?? {}),
    folders: (input.folders ?? []).map((folder) => [
      folder.uri,
      configurationModel(folder.values ?? {}),
    ]),
    configurationScopes: input.configurationScopes ?? [],
  };
}
