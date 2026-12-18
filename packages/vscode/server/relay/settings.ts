import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { asObject } from "@ttyx/vscode-protocol";

const OVERRIDE_IDENTIFIER = /\[([^\]]+)\]/g;
const OVERRIDE_PROPERTY = /^(\[[^\]]+\])+$/;

export interface UserSettings {
  file: string;
  settings: Record<string, unknown>;
  problem: string | null;
}

export interface ConfigurationOverride {
  identifiers: string[];
  keys: string[];
  contents: Record<string, unknown>;
}

export interface ConfigurationModel {
  contents: Record<string, unknown>;
  keys: string[];
  overrides: ConfigurationOverride[];
  raw: undefined;
}

export async function readUserSettings(
  userDataDir: string,
  log: (message: string) => void = () => {},
): Promise<UserSettings> {
  const file = join(userDataDir, "User", "settings.json");
  try {
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("settings must be a JSON object");
    return {
      file,
      settings: parsed as Record<string, unknown>,
      problem: null,
    };
  } catch (error) {
    const problem = `${file}: ${(error as Error)?.message ?? error}`;
    log(`VS Code relay: ${problem}`);
    return { file, settings: {}, problem };
  }
}

export function contributedDefaults(
  extensions: unknown,
): Record<string, unknown> {
  const defaults: Record<string, unknown> = {};
  for (const extension of (extensions ?? []) as unknown[]) {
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

function valuesTree(properties: Record<string, unknown>) {
  const root = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of Object.entries(properties)) {
    addToValueTree(root, key, value);
  }
  return root;
}

// The extension host builds its configuration from an already parsed model, so
// the relay has to produce the nested contents tree and the override entries.
export function configurationModel(
  raw: Record<string, unknown>,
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
