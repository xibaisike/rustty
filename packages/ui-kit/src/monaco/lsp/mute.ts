// Built-in semantic services yield to bound language servers (design decision
// D9; spec "Built-in services yield to bound servers").
//
// Monaco configures its built-in TS/JS, JSON, CSS, and HTML diagnostics
// globally per language family — there is no per-model switch. The kit
// therefore counts bound documents per family: the first bind mutes the
// built-in service, the last unbind restores the snapshot taken at mute time.
// Languages outside the smart-service families are untouched.
//
// The exact switches differ per service in monaco 0.57:
//   typescript/javascript  typescriptDefaults.setDiagnosticsOptions({
//                            ...options, noSemanticValidation: true })
//   json                   jsonDefaults.setDiagnosticsOptions({
//                            ...options, validate: false })
//   css                    cssDefaults.setOptions({ ...options, validate: false })
//   html                   htmlDefaults.setModeConfiguration({
//                            ...modeConfiguration, diagnostics: false })
// (HTML has no `validate` option; its worker diagnostics are gated by the
// mode configuration.)

import type { MonacoRuntime } from "../loader";
import type { LspDisposable } from "./types";

type MuteFamily = "typescript" | "javascript" | "json" | "css" | "html";

/** Monaco language id → the built-in service that publishes diagnostics for
 * it. jsx/tsx are separate ids on some runtimes, the same service either way. */
const LANGUAGE_FAMILIES: Readonly<Record<string, MuteFamily>> = {
  typescript: "typescript",
  typescriptreact: "typescript",
  tsx: "typescript",
  javascript: "javascript",
  javascriptreact: "javascript",
  jsx: "javascript",
  json: "json",
  jsonc: "json",
  css: "css",
  html: "html",
};

interface FamilyState {
  count: number;
  restore: () => void;
}

/** Per-runtime counters so two runtimes (tests, embedded surfaces) never
 * share a flip. */
let familyStates = new WeakMap<MonacoRuntime, Map<MuteFamily, FamilyState>>();

function muteFamily(runtime: MonacoRuntime, family: MuteFamily): () => void {
  switch (family) {
    case "typescript": {
      const defaults = runtime.typescript.typescriptDefaults;
      const snapshot = { ...defaults.getDiagnosticsOptions() };
      defaults.setDiagnosticsOptions({
        ...snapshot,
        noSemanticValidation: true,
      });
      return () => defaults.setDiagnosticsOptions({ ...snapshot });
    }
    case "javascript": {
      const defaults = runtime.typescript.javascriptDefaults;
      const snapshot = { ...defaults.getDiagnosticsOptions() };
      defaults.setDiagnosticsOptions({
        ...snapshot,
        noSemanticValidation: true,
      });
      return () => defaults.setDiagnosticsOptions({ ...snapshot });
    }
    case "json": {
      const defaults = runtime.json.jsonDefaults;
      const snapshot = { ...defaults.diagnosticsOptions };
      defaults.setDiagnosticsOptions({ ...snapshot, validate: false });
      return () => defaults.setDiagnosticsOptions({ ...snapshot });
    }
    case "css": {
      const defaults = runtime.css.cssDefaults;
      const snapshot = { ...defaults.options };
      defaults.setOptions({ ...snapshot, validate: false });
      return () => defaults.setOptions({ ...snapshot });
    }
    case "html": {
      const defaults = runtime.html.htmlDefaults;
      const snapshot = { ...defaults.modeConfiguration };
      defaults.setModeConfiguration({ ...snapshot, diagnostics: false });
      return () => defaults.setModeConfiguration({ ...snapshot });
    }
  }
}

function statesFor(runtime: MonacoRuntime): Map<MuteFamily, FamilyState> {
  let states = familyStates.get(runtime);
  if (!states) {
    states = new Map();
    familyStates.set(runtime, states);
  }
  return states;
}

/**
 * Called when a document of `languageId` binds to a server. Returns a handle
 * whose `dispose()` decrements the family's count and restores the snapshot on
 * the last release, or null for languages with no built-in smart service (or
 * a runtime that lacks the language services).
 */
export function acquireSemanticMute(
  runtime: MonacoRuntime,
  languageId: string | undefined,
): LspDisposable | null {
  const family = languageId ? LANGUAGE_FAMILIES[languageId] : undefined;
  if (!family) return null;
  const states = statesFor(runtime);
  const existing = states.get(family);
  if (existing) {
    existing.count += 1;
  } else {
    let restore: () => void;
    try {
      restore = muteFamily(runtime, family);
    } catch {
      // A runtime without the bundled language service cannot be muted; the
      // editor must keep working regardless.
      return null;
    }
    states.set(family, { count: 1, restore });
  }
  let released = false;
  return {
    dispose: () => {
      if (released) return;
      released = true;
      const state = states.get(family);
      if (!state) return;
      state.count -= 1;
      if (state.count <= 0) {
        states.delete(family);
        state.restore();
      }
    },
  };
}

/** Test seam: forget all per-runtime counts without restoring anything. */
export function __resetSemanticMuteState(): void {
  familyStates = new WeakMap();
}
