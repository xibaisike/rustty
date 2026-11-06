/**
 * The LSP section's per-device enablement store (task 6.1, design D7).
 *
 * Key `ttyd-lsp-enabled`, version 1: a preset id → boolean map through the
 * shared versioned-envelope persistence (`settings/persistence.ts`). An absent
 * entry means enabled, so a detected preset is active by default and the
 * switch is the opt-out; only explicit choices are stored. A corrupt,
 * unparseable, or foreign-version payload falls back to the empty map — i.e.
 * every preset enabled — like every other persisted settings store.
 *
 * The registry itself is server configuration; this store never holds preset
 * definitions, only the device's booleans, and writes notify subscribers
 * synchronously so an open Settings section and the editor attach path agree
 * without a reload.
 */

import { createPersistedStore } from "./persistence";

/** Preset id → enabled. An absent id is enabled (the documented default). */
export type LspEnablement = Record<string, boolean>;

/** localStorage key for the per-device enablement overrides. */
export const LSP_ENABLEMENT_STORAGE_KEY = "ttyd-lsp-enabled";

function parseEnablement(value: unknown): LspEnablement | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return null;
  }
  const entries = Object.entries(value as Record<string, unknown>);
  const result: LspEnablement = {};
  for (const [presetId, enabled] of entries) {
    // Keys are always strings, but an empty id could never name a preset and
    // a non-boolean value would make the map's meaning ambiguous: treat the
    // whole payload as corrupt rather than half-applying it.
    if (presetId.length === 0 || typeof enabled !== "boolean") return null;
    result[presetId] = enabled;
  }
  return result;
}

const store = createPersistedStore<LspEnablement>({
  key: LSP_ENABLEMENT_STORAGE_KEY,
  version: 1,
  defaults: () => ({}),
  parse: parseEnablement,
});

/** The stored overrides: only preset ids the user explicitly toggled. */
export function getLspEnablement(): LspEnablement {
  return store.get();
}

/** True for every preset the user has not explicitly disabled. */
export function isLspEnabled(presetId: string): boolean {
  return store.get()[presetId] !== false;
}

/**
 * Applies one device preference immediately. Setting the effective default
 * (already enabled) is a no-op: absent entries stay absent.
 */
export function setLspEnabled(presetId: string, enabled: boolean): void {
  const current = store.get();
  if ((current[presetId] ?? true) === enabled) return;
  store.set({ ...current, [presetId]: enabled });
}

/** Subscribe to writes; the returned function unsubscribes. */
export function subscribeLspEnablement(listener: () => void): () => void {
  return store.subscribe(listener);
}

/** Restore the detected-enabled defaults: drop every stored override. */
export function resetLspEnablement(): void {
  store.set({});
}

/** Test seam: clear both the stored payload and the in-memory overrides. */
export function __resetLspEnablementForTests(): void {
  store.set({});
  try {
    window.localStorage.removeItem(LSP_ENABLEMENT_STORAGE_KEY);
  } catch {
    // Storage unavailable: the in-memory reset above is all there is.
  }
}
