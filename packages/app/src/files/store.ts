/**
 * The `ttyd-file-routing` store: the validated suffix rules and the default
 * open area. Unknown editors and malformed rules are dropped on read; the
 * area falls back to `right` independently, so a bad area never loses rules.
 */

import { useSyncExternalStore } from "react";

import { createPersistedStore } from "../settings/persistence";
import {
  DEFAULT_OPEN_AREA,
  type FileEditor,
  type FileRoutingRule,
  isFileEditor,
  isOpenArea,
  MAX_ROUTING_RULES,
  normalizeSuffix,
  type OpenArea,
  routingErrorMessage,
  validateSuffix,
} from "./routing";

export interface FileRoutingState {
  rules: FileRoutingRule[];
  defaultArea: OpenArea;
}

export type AddRuleResult = { ok: true } | { ok: false; message: string };

const store = createPersistedStore<FileRoutingState>({
  key: "ttyd-file-routing",
  version: 1,
  defaults: () => ({ rules: [], defaultArea: DEFAULT_OPEN_AREA }),
  parse: (value) => {
    if (typeof value !== "object" || value === null) return null;
    const raw = value as { rules?: unknown; defaultArea?: unknown };
    const rules: FileRoutingRule[] = [];
    const seen = new Set<string>();
    if (Array.isArray(raw.rules)) {
      for (const entry of raw.rules) {
        if (typeof entry !== "object" || entry === null) continue;
        const { suffix, editor } = entry as {
          suffix?: unknown;
          editor?: unknown;
        };
        if (typeof suffix !== "string" || !isFileEditor(editor)) continue;
        const normalized = normalizeSuffix(suffix);
        const error = validateSuffix(normalized, rules);
        if (error && error !== "limit") continue;
        if (error === "limit") break;
        const key = normalized.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        rules.push({ suffix: normalized, editor });
        if (rules.length >= MAX_ROUTING_RULES) break;
      }
    }
    return {
      rules,
      // A profile saved while the left zone existed: files now open in the
      // right zone, where a left-homed surface migrates to.
      defaultArea:
        raw.defaultArea === "left"
          ? "right"
          : isOpenArea(raw.defaultArea)
            ? raw.defaultArea
            : DEFAULT_OPEN_AREA,
    };
  },
});

export function getFileRouting(): FileRoutingState {
  return store.get();
}

export function subscribeFileRouting(listener: () => void): () => void {
  return store.subscribe(listener);
}

export function useFileRouting(): FileRoutingState {
  return useSyncExternalStore(subscribeFileRouting, store.get, store.get);
}

/** Add a rule after normalization and validation; a rejection changes nothing. */
export function addRoutingRule(
  rawSuffix: string,
  editor: FileEditor,
): AddRuleResult {
  const state = store.get();
  const suffix = normalizeSuffix(rawSuffix);
  const error = validateSuffix(suffix, state.rules);
  if (error) return { ok: false, message: routingErrorMessage(error) };
  store.set({
    ...state,
    rules: [...state.rules, { suffix, editor }],
  });
  return { ok: true };
}

/** Change one rule's editor, keyed case-insensitively by its suffix. */
export function updateRoutingRule(suffix: string, editor: FileEditor): void {
  const state = store.get();
  const key = normalizeSuffix(suffix).toLowerCase();
  const rules = state.rules.map((rule) =>
    rule.suffix.toLowerCase() === key ? { ...rule, editor } : rule,
  );
  store.set({ ...state, rules });
}

export function removeRoutingRule(suffix: string): void {
  const state = store.get();
  const key = normalizeSuffix(suffix).toLowerCase();
  store.set({
    ...state,
    rules: state.rules.filter((rule) => rule.suffix.toLowerCase() !== key),
  });
}

export function setDefaultOpenArea(area: OpenArea): void {
  store.set({ ...store.get(), defaultArea: area });
}

export function resetFileRouting(): void {
  store.set({ rules: [], defaultArea: DEFAULT_OPEN_AREA });
}
