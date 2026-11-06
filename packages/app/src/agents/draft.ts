/**
 * Engine-registry drafts for the Agents section (design D9, task 6.1).
 *
 * The dialog edits a *draft* copy of the server's `GET /api/agent/engines`
 * projection. Nothing reaches the server until Save, and a rejected save keeps
 * the draft intact with per-field messages mapped from the response.
 *
 * Secret discipline: an engine's API key is an env entry whose value is
 * exactly `${secret:NAME}`. The draft stores only the entry name and the
 * secret variable name — never a value — and re-submits the reference on save.
 */

import type { FieldError } from "./validation";

export type PromptVia = "stdin" | "argv-last";

/**
 * One variable-backed env row (the API-key entry is kept out of this list).
 * The editor never holds a value: the entry is `env[key] = ${secret:variable}`
 * and the server is the only place secrets live.
 */
export interface EnvRow {
  key: string;
  variable: string;
  set: boolean;
}

/** One engine as the user edits it. `name` is the loaded key ("" for new). */
export interface EngineDraft {
  name: string;
  cmd: string;
  args: string[];
  promptVia: PromptVia;
  resumeFlag: string[];
  models: string[];
  baseUrl: string;
  /** Env entry that carries the API key (`""` = none configured). */
  apiKeyEnv: string;
  /** Server variable the key reference points at (`""` = none configured). */
  apiKeyVar: string;
  /** Whether that server variable is set (server-reported, read-only). */
  apiKeySet: boolean;
  /** Every other env entry (name + secret variable + presence). */
  env: EnvRow[];
}

/** The wire projection of one engine, as the server lists it. */
export interface EngineWireInfo {
  name: string;
  cmd: string;
  args?: string[];
  promptVia?: PromptVia;
  resumeFlag?: string[];
  envNames?: string[];
  envSet?: Record<string, boolean>;
  models?: string[];
  baseUrl?: string | null;
  apiKeyEnv?: string | null;
  apiKeySet?: boolean;
}

/** The wire body of one engine, as the server accepts it on Save. */
export interface EngineWireBody {
  cmd: string;
  args: string[];
  env: Record<string, string>;
  promptVia: PromptVia;
  resume_flag?: never;
  resumeFlag: string[];
  models: string[];
  baseUrl?: string;
}

const SECRET_PREFIX = "${secret:";
const SECRET_SUFFIX = "}";

/** `NAME` from `${secret:NAME}`, or null when the value is not a ref. */
export function secretNameOf(value: string): string | null {
  if (!value.startsWith(SECRET_PREFIX) || !value.endsWith(SECRET_SUFFIX)) {
    return null;
  }
  const name = value.slice(SECRET_PREFIX.length, -SECRET_SUFFIX.length);
  if (!name || name.includes("{") || name.includes("}")) return null;
  return name;
}

export function secretRef(name: string): string {
  return `${SECRET_PREFIX}${name}${SECRET_SUFFIX}`;
}

/** Draft from the server listing. The API-key entry leaves the env list. */
export function draftFromInfo(info: EngineWireInfo): EngineDraft {
  const envNames = Object.keys(info.envSet ?? {});
  const apiKeyEnv = info.apiKeyEnv ?? "";
  // The value was never sent to the browser, so the variable name defaults to
  // the entry name — the documented `env[NAME] = ${secret:NAME}` shape.
  const apiKeyVar = apiKeyEnv;
  const apiKeySet = info.apiKeySet ?? false;
  const env: EnvRow[] = envNames
    .filter((key) => key !== apiKeyEnv)
    .map((key) => ({
      key,
      variable: key,
      set: Boolean(info.envSet?.[key]),
    }));
  return {
    name: info.name,
    cmd: info.cmd,
    args: [...(info.args ?? [])],
    promptVia: info.promptVia === "argv-last" ? "argv-last" : "stdin",
    resumeFlag: [...(info.resumeFlag ?? [])],
    models: [...(info.models ?? [])],
    baseUrl: info.baseUrl ?? "",
    apiKeyEnv,
    apiKeyVar,
    apiKeySet,
    env,
  };
}

/**
 * Draft → wire body. Blank env rows are dropped; the API-key row is rebuilt
 * from the two names, so a key value can never be submitted.
 */
export function bodyFromDraft(draft: EngineDraft): EngineWireBody {
  const env: Record<string, string> = {};
  for (const row of draft.env) {
    const key = row.key.trim();
    if (!key) continue;
    env[key] = secretRef(row.variable.trim() || key);
  }
  const apiKeyEnv = draft.apiKeyEnv.trim();
  if (apiKeyEnv) {
    const variable = draft.apiKeyVar.trim();
    env[apiKeyEnv] = secretRef(variable || apiKeyEnv);
  }
  const body: EngineWireBody = {
    cmd: draft.cmd.trim(),
    args: draft.args,
    env,
    promptVia: draft.promptVia,
    resumeFlag: draft.resumeFlag,
    models: draft.models,
  };
  if (draft.baseUrl.trim()) body.baseUrl = draft.baseUrl.trim();
  return body;
}

/** A blank engine draft, named so a Save can address it. */
export function blankDraft(name = ""): EngineDraft {
  return {
    name,
    cmd: "",
    args: [],
    promptVia: "stdin",
    resumeFlag: [],
    models: [],
    baseUrl: "",
    apiKeyEnv: "",
    apiKeyVar: "",
    apiKeySet: false,
    env: [],
  };
}

/** Stable comparison key for dirty detection. */
export function draftFingerprint(draft: EngineDraft): string {
  return JSON.stringify({
    ...bodyFromDraft(draft),
    name: draft.name.trim(),
  });
}

export function fingerprints(
  drafts: Record<string, EngineDraft>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(drafts)) {
    out[key] = draftFingerprint(drafts[key]);
  }
  return out;
}

/** Field errors grouped per engine name, for inline rendering. */
export function errorsByEngine(
  errors: readonly FieldError[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const error of errors) {
    const match = /^engines\.([^.]+)(?:\.|$)/.exec(error.field);
    const name = match ? match[1] : "";
    const bucket = out[name] ?? [];
    bucket.push(error.message);
    out[name] = bucket;
  }
  return out;
}
