/**
 * The client half of the engine-registry validation (design D6). It mirrors
 * the server's rules so the draft can fail fast with the same field paths the
 * server would return; the server remains authoritative.
 */

import type { EngineDraft } from "./draft";

export interface FieldError {
  field: string;
  message: string;
}

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const MAX_MODEL_LENGTH = 128;
const MAX_MODELS = 32;

function isHttpUrl(value: string): boolean {
  const rest = value.startsWith("https://")
    ? value.slice("https://".length)
    : value.startsWith("http://")
      ? value.slice("http://".length)
      : null;
  return (
    rest !== null &&
    rest.length > 0 &&
    !rest.startsWith("/") &&
    !/\s/.test(rest)
  );
}

/**
 * Validate one draft. `field` paths match the server's (`engines.<name>.<field>`)
 * so the response mapping in the store needs no translation.
 */
export function validateDraft(draft: EngineDraft): FieldError[] {
  const errors: FieldError[] = [];
  const name = draft.name.trim();
  const at = (field: string) => `engines.${name || "(unnamed)"}.${field}`;

  if (!NAME_PATTERN.test(name)) {
    errors.push({
      field: `engines.${name || "(unnamed)"}`,
      message:
        "Engine names start with a letter or digit and use only letters, digits, `.`, `_`, `-` (max 64).",
    });
  }
  if (!draft.cmd.trim()) {
    errors.push({ field: at("cmd"), message: "A command is required." });
  }
  if (
    [draft.cmd, ...draft.args, ...draft.resumeFlag].some((text) =>
      text.includes("\0"),
    )
  ) {
    errors.push({
      field: at("cmd"),
      message: "Commands, arguments, and flags must not contain NUL bytes.",
    });
  }
  if (draft.models.length > MAX_MODELS) {
    errors.push({
      field: at("models"),
      message: `At most ${MAX_MODELS} models can be listed.`,
    });
  }
  const seen = new Set<string>();
  for (const model of draft.models) {
    if (!model.trim()) {
      errors.push({
        field: at("models"),
        message: "Model names must not be empty.",
      });
      continue;
    }
    if (model.length > MAX_MODEL_LENGTH) {
      errors.push({
        field: at("models"),
        message: `Model names are limited to ${MAX_MODEL_LENGTH} characters.`,
      });
    }
    if (seen.has(model)) {
      errors.push({
        field: at("models"),
        message: `Model \`${model}\` is listed twice.`,
      });
    }
    seen.add(model);
  }
  if (draft.baseUrl.trim() && !isHttpUrl(draft.baseUrl.trim())) {
    errors.push({
      field: at("baseUrl"),
      message:
        "A base URL must start with http:// or https:// and name a host.",
    });
  }
  for (const row of draft.env) {
    if (!row.key.trim()) {
      errors.push({
        field: at("env"),
        message: "Environment variable names must not be empty.",
      });
    }
    if (!row.variable.trim()) {
      errors.push({
        field: at("env"),
        message: "Each environment entry needs a server variable name.",
      });
    }
  }
  if (draft.apiKeyEnv.trim() && !draft.apiKeyVar.trim()) {
    errors.push({
      field: at("env"),
      message: "The API key entry needs a server variable name.",
    });
  }
  return errors;
}

/** Validate the whole registry: unique names plus each engine's own rules. */
export function validateRegistry(drafts: readonly EngineDraft[]): FieldError[] {
  const errors: FieldError[] = [];
  const names = new Set<string>();
  for (const draft of drafts) {
    const name = draft.name.trim();
    if (name && names.has(name)) {
      errors.push({
        field: `engines.${name}`,
        message: "Engine names must be unique.",
      });
    }
    names.add(name);
    errors.push(...validateDraft(draft));
  }
  return errors;
}

/** Human-readable summary for a `fields` response without messages. */
export function summarizeErrors(errors: readonly FieldError[]): string {
  if (errors.length === 0) return "The server rejected the engine settings.";
  if (errors.length === 1) return errors[0].message;
  return `${errors[0].message} (+${errors.length - 1} more)`;
}
