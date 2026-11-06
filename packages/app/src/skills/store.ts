/**
 * The Skills section's model (task 7.3): the server's read-only discovery
 * listing plus the per-device enable list.
 *
 * Discovery is server-owned and recomputed on every request, so the listing is
 * never persisted; only the enabled ids are, in `ttyd-skills-enabled` v1. An
 * id that disappears from the listing stays in the stored list untouched (its
 * skill may reappear when a project is opened again) but is shown as missing
 * so the user can drop it deliberately.
 */

import { useSyncExternalStore } from "react";

import { createPersistedStore } from "../settings/persistence";
import { apiUrl } from "../utils/apiUrl";

/** One discovered skill, exactly as `GET /api/agent/skills` lists it. */
export interface SkillListing {
  id: string;
  name: string;
  description: string;
  source: string;
  rootLabel: string;
}

export interface SkillsState {
  status: "idle" | "loading" | "ready" | "error";
  error: string | null;
  skills: SkillListing[];
  enabled: string[];
}

interface EnabledPrefs {
  enabled: string[];
}

const prefs = createPersistedStore<EnabledPrefs>({
  key: "ttyd-skills-enabled",
  version: 1,
  defaults: () => ({ enabled: [] }),
  parse: (value) => {
    if (typeof value !== "object" || value === null) return null;
    const raw = (value as { enabled?: unknown }).enabled;
    if (!Array.isArray(raw)) return null;
    return {
      enabled: raw.filter(
        (entry): entry is string =>
          typeof entry === "string" && entry.length > 0,
      ),
    };
  },
});

let state: SkillsState = {
  status: "idle",
  error: null,
  skills: [],
  enabled: prefs.get().enabled,
};
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function commit(next: Partial<SkillsState>): void {
  state = { ...state, ...next };
  emit();
}

export function getSkillsState(): SkillsState {
  return state;
}

export function subscribeSkills(listener: () => void): () => void {
  listeners.add(listener);
  // The persisted list is device-wide: any store write re-renders the section.
  const unsubscribe = prefs.subscribe(() => {
    commit({ enabled: prefs.get().enabled });
  });
  return () => {
    listeners.delete(listener);
    unsubscribe();
  };
}

export function useSkills(): SkillsState {
  return useSyncExternalStore(subscribeSkills, getSkillsState, getSkillsState);
}

export function __resetSkillsForTests(): void {
  state = {
    status: "idle",
    error: null,
    skills: [],
    enabled: prefs.get().enabled,
  };
  emit();
}

/** Test seam: clear the device list too (the store keeps it in memory). */
export function __resetSkillsPrefsForTests(): void {
  prefs.set({ enabled: [] });
  state = { status: "idle", error: null, skills: [], enabled: [] };
  emit();
}

/** GET the discovery listing. Failures keep the previous list. */
export async function loadSkills(): Promise<void> {
  commit({ status: "loading", error: null });
  try {
    const response = await fetch(apiUrl("/api/agent/skills"));
    if (!response.ok) {
      commit({
        status: "error",
        error: `Could not load skills (HTTP ${response.status}).`,
      });
      return;
    }
    const body = (await response.json()) as { skills?: unknown };
    const skills = Array.isArray(body.skills)
      ? body.skills.filter(isSkillListing)
      : [];
    commit({ status: "ready", error: null, skills });
  } catch {
    commit({ status: "error", error: "Could not reach the server." });
  }
}

function isSkillListing(value: unknown): value is SkillListing {
  if (typeof value !== "object" || value === null) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.id === "string" &&
    typeof entry.name === "string" &&
    typeof entry.description === "string" &&
    typeof entry.source === "string" &&
    typeof entry.rootLabel === "string"
  );
}

export function isSkillEnabled(id: string): boolean {
  return state.enabled.includes(id);
}

/** Toggle one id in the device list; the write is persisted immediately. */
export function setSkillEnabled(id: string, enabled: boolean): void {
  const current = prefs.get().enabled;
  const has = current.includes(id);
  if (enabled === has) return;
  const next = enabled
    ? [...current, id]
    : current.filter((entry) => entry !== id);
  prefs.set({ enabled: next });
  commit({ enabled: next });
}

export function enabledSkillIds(): string[] {
  return [...prefs.get().enabled];
}

/** Drop every id the current listing no longer offers. */
export function pruneMissingSkills(): void {
  const known = new Set(state.skills.map((skill) => skill.id));
  const next = prefs.get().enabled.filter((id) => known.has(id));
  if (next.length === prefs.get().enabled.length) return;
  prefs.set({ enabled: next });
  commit({ enabled: next });
}

/** Stored ids with no matching listing entry (project closed, skill removed). */
export function missingSkillIds(): string[] {
  const known = new Set(state.skills.map((skill) => skill.id));
  return state.enabled.filter((id) => !known.has(id));
}

export function resetSkillsEnabled(): void {
  prefs.set({ enabled: [] });
  commit({ enabled: [] });
}
