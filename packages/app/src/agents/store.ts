/**
 * The Agents section's model/controller (task 6.1, design D6/D9).
 *
 * State lives outside React so the draft survives section switches (the
 * Settings dialog unmounts inactive panels). Views read it through
 * `useSyncExternalStore` and the section calls the exported actions.
 *
 * Lifecycle:
 * - `loadEngines()` runs when the section opens: GET the sanitized listing,
 *   build the loaded snapshot and a draft copy, clear the dirty flag.
 * - Draft edits mutate `draft` only; `dirty` is derived by comparing
 *   fingerprints against `loaded`, so an edit that lands back on the original
 *   value is not dirty.
 * - `saveAgents()` validates locally, PUTs the whole map, and on success
 *   adopts the server's new listing. A local or server rejection keeps the
 *   draft and records `fieldErrors`.
 * - `discardAgentsDraft()` restores the loaded snapshot.
 */

import { useSyncExternalStore } from "react";

import { apiUrl } from "../utils/apiUrl";
import {
  blankDraft,
  bodyFromDraft,
  draftFingerprint,
  draftFromInfo,
  type EngineDraft,
  type EngineWireInfo,
  fingerprints,
} from "./draft";
import {
  type FieldError,
  summarizeErrors,
  validateRegistry,
} from "./validation";

export interface AgentsState {
  status: "idle" | "loading" | "ready" | "error";
  /** Load failure message (the section retries on demand). */
  error: string | null;
  /** Engine names in server order. */
  order: string[];
  loaded: Record<string, EngineDraft>;
  draft: Record<string, EngineDraft>;
  /** Draft keys that do not exist on the server yet. */
  created: string[];
  dirty: boolean;
  saving: boolean;
  /** Save failure message (local validation or server refusal). */
  saveError: string | null;
  fieldErrors: FieldError[];
  /** False when the server has no `--engines-config` (409). */
  editable: boolean;
}

const initialState = (): AgentsState => ({
  status: "idle",
  error: null,
  order: [],
  loaded: {},
  draft: {},
  created: [],
  dirty: false,
  saving: false,
  saveError: null,
  fieldErrors: [],
  editable: true,
});

let state = initialState();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

/**
 * Dirty = an added engine, a removed engine, or any draft that differs from
 * the loaded snapshot. Comparing fingerprints means an edit reverted by hand
 * is not dirty.
 */
function computeDirty(next: AgentsState): boolean {
  if (next.status !== "ready") return false;
  if (next.created.length > 0) return true;
  const loaded = fingerprints(next.loaded);
  const draft = fingerprints(next.draft);
  const loadedKeys = Object.keys(loaded);
  if (loadedKeys.length !== Object.keys(draft).length) return true;
  return loadedKeys.some((key) => draft[key] !== loaded[key]);
}

function commit(next: Partial<AgentsState>): void {
  const merged = { ...state, ...next };
  merged.dirty = computeDirty(merged);
  state = merged;
  emit();
}

export function getAgentsState(): AgentsState {
  return state;
}

export function subscribeAgents(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useAgents(): AgentsState {
  return useSyncExternalStore(subscribeAgents, getAgentsState, getAgentsState);
}

export function isAgentsDirty(): boolean {
  return state.dirty;
}

/** Reset to the idle state (tests, and after a successful discard). */
export function __resetAgentsForTests(): void {
  state = initialState();
  emit();
}

interface EnginesResponse {
  engines: EngineWireInfo[];
}

function adoptListing(listing: EngineWireInfo[]): Partial<AgentsState> {
  const order: string[] = [];
  const loaded: Record<string, EngineDraft> = {};
  for (const info of listing) {
    if (loaded[info.name]) continue;
    order.push(info.name);
    loaded[info.name] = draftFromInfo(info);
  }
  const draft: Record<string, EngineDraft> = {};
  for (const name of order) draft[name] = { ...loaded[name] };
  return {
    status: "ready",
    error: null,
    order,
    loaded,
    draft,
    created: [],
    fieldErrors: [],
    saveError: null,
  };
}

/** GET the listing and (re)build the draft. Failures keep the previous state. */
export async function loadEngines(): Promise<void> {
  commit({ status: "loading", error: null });
  try {
    const response = await fetch(apiUrl("/api/agent/engines"));
    if (!response.ok) {
      commit({
        status: "error",
        error: `Could not load engines (HTTP ${response.status}).`,
      });
      return;
    }
    const body = (await response.json()) as EnginesResponse;
    commit(adoptListing(Array.isArray(body.engines) ? body.engines : []));
  } catch {
    commit({ status: "error", error: "Could not reach the server." });
  }
}

/** Patch one engine's draft fields. The key is the loaded name. */
export function updateEngineDraft(
  key: string,
  patch: Partial<EngineDraft>,
): void {
  const draft = state.draft[key];
  if (!draft) return;
  commit({
    draft: { ...state.draft, [key]: { ...draft, ...patch } },
    saveError: null,
  });
}

/**
 * Rename an engine by editing its draft name; the map key stays the loaded
 * name so the card keeps its identity while the new name is typed.
 */
export function renameEngineDraft(key: string, name: string): void {
  updateEngineDraft(key, { name });
}

/** Append a blank engine draft named `engine-N` (unique). */
export function addEngineDraft(): string {
  let index = state.order.length + 1;
  while (
    state.draft[`engine-${index}`] ||
    state.order.includes(`engine-${index}`)
  ) {
    index += 1;
  }
  const key = `engine-${index}`;
  commit({
    order: [...state.order, key],
    draft: { ...state.draft, [key]: blankDraft(key) },
    created: [...state.created, key],
    saveError: null,
  });
  return key;
}

export function removeEngineDraft(key: string): void {
  // `loaded` keeps the engine: dropping it is an edit that Save applies and
  // Cancel (or a section switch's discard) undoes.
  const draft = { ...state.draft };
  delete draft[key];
  commit({
    order: state.order.filter((name) => name !== key),
    draft,
    created: state.created.filter((name) => name !== key),
    saveError: null,
  });
}

/** Drop unsaved edits: added engines disappear and drafts become loaded ones. */
export function discardAgentsDraft(): void {
  const draft: Record<string, EngineDraft> = {};
  for (const name of Object.keys(state.loaded)) {
    draft[name] = { ...state.loaded[name] };
  }
  commit({
    draft,
    order: Object.keys(state.loaded),
    created: [],
    fieldErrors: [],
    saveError: null,
  });
}

const SERVER_FIELDS = /^engines\./;

function fieldsOf(body: unknown): FieldError[] {
  if (typeof body !== "object" || body === null) return [];
  const fields = (body as { fields?: unknown }).fields;
  if (!Array.isArray(fields)) return [];
  return fields.flatMap((entry) => {
    if (typeof entry !== "object" || entry === null) return [];
    const { field, message } = entry as { field?: unknown; message?: unknown };
    if (typeof field !== "string" || typeof message !== "string") return [];
    return [{ field, message }];
  });
}

function messageOf(body: unknown, fallback: string): string {
  if (typeof body === "object" && body !== null) {
    const message = (body as { message?: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return fallback;
}

/**
 * Local validation → PUT. Returns true when the server accepted the map.
 * Every failure path leaves the draft exactly as it was for a retry.
 */
export async function saveAgents(): Promise<boolean> {
  if (state.status !== "ready" || state.saving) return false;
  const drafts = state.order.map((key) => state.draft[key]).filter(Boolean);
  const localErrors = validateRegistry(drafts);
  if (localErrors.length > 0) {
    commit({
      fieldErrors: localErrors,
      saveError: summarizeErrors(localErrors),
    });
    return false;
  }

  const engines: Record<string, ReturnType<typeof bodyFromDraft>> = {};
  for (const key of state.order) {
    const draft = state.draft[key];
    if (!draft) continue;
    engines[draft.name.trim()] = bodyFromDraft(draft);
  }

  commit({ saving: true, saveError: null, fieldErrors: [] });
  try {
    const response = await fetch(apiUrl("/api/agent/engines"), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ engines }),
    });
    const body: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const fields = fieldsOf(body);
      commit({
        saving: false,
        editable: response.status !== 409,
        fieldErrors: fields.filter((error) => SERVER_FIELDS.test(error.field)),
        saveError: messageOf(
          body,
          response.status === 409
            ? "This server was started without an engines config, so engine edits cannot be saved."
            : "The server rejected the engine settings.",
        ),
      });
      return false;
    }
    // Success: the response is the new listing, so the draft resets from it.
    const listing =
      (body as { engines?: EngineWireInfo[] } | null)?.engines ?? [];
    commit({ saving: false, editable: true, ...adoptListing(listing) });
    return true;
  } catch {
    commit({
      saving: false,
      saveError: "Could not reach the server; the draft was kept.",
    });
    return false;
  }
}

/** Test/seam helper: the fingerprint of one draft. */
export function fingerprintOf(key: string): string | null {
  const draft = state.draft[key];
  return draft ? draftFingerprint(draft) : null;
}
