import { readFile } from "node:fs/promises";
import { join } from "node:path";

const OVERRIDE_IDENTIFIER = /\[([^\]]+)\]/g;
const OVERRIDE_PROPERTY = /^(\[[^\]]+\])+$/;

export async function readUserSettings(userDataDir, log = () => {}) {
  const file = join(userDataDir, "User", "settings.json");
  try {
    const parsed = JSON.parse(await readFile(file, "utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("settings must be a JSON object");
    return { file, settings: parsed, problem: null };
  } catch (error) {
    const problem = `${file}: ${error?.message ?? error}`;
    log(`VS Code relay: ${problem}`);
    return { file, settings: {}, problem };
  }
}

export function contributedDefaults(extensions) {
  const defaults = {};
  for (const extension of extensions ?? []) {
    const contributed = extension?.contributes?.configuration;
    const entries = Array.isArray(contributed)
      ? contributed
      : contributed
        ? [contributed]
        : [];
    for (const entry of entries) {
      const properties = entry?.properties;
      if (!properties || typeof properties !== "object") continue;
      for (const [key, property] of Object.entries(properties)) {
        if (property && Object.hasOwn(property, "default"))
          defaults[key] = property.default;
      }
    }
  }
  return defaults;
}

function addToValueTree(root, key, value) {
  const segments = key.split(".");
  const last = segments.pop();
  let current = root;
  for (const segment of segments) {
    const next = current[segment];
    if (next === undefined) {
      current[segment] = Object.create(null);
      current = current[segment];
      continue;
    }
    if (next === null || typeof next !== "object") return;
    current = next;
  }
  if (current && typeof current === "object") current[last] = value;
}

function valuesTree(properties) {
  const root = Object.create(null);
  for (const [key, value] of Object.entries(properties)) {
    addToValueTree(root, key, value);
  }
  return root;
}

// The extension host builds its configuration from an already parsed model, so
// the relay has to produce the nested contents tree and the override entries.
export function configurationModel(raw) {
  const keys = Object.keys(raw);
  const overrides = [];
  for (const key of keys) {
    if (!OVERRIDE_PROPERTY.test(key)) continue;
    const value = raw[key];
    if (!value || typeof value !== "object" || Array.isArray(value)) continue;
    const identifiers = [];
    for (const match of key.matchAll(OVERRIDE_IDENTIFIER)) {
      const identifier = match[1].trim();
      if (identifier && !identifiers.includes(identifier))
        identifiers.push(identifier);
    }
    overrides.push({
      identifiers,
      keys: Object.keys(value),
      contents: valuesTree(value),
    });
  }
  return { contents: valuesTree(raw), keys, overrides, raw: undefined };
}

export function emptyConfigurationModel() {
  return { contents: {}, keys: [], overrides: [], raw: undefined };
}
