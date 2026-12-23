/**
 * What a row can say about an extension before anything is installed: whether
 * ttyx's browser worker can run it, and whether its declared engine range
 * covers the runtime ttyx hosts. Both are read from the extension's own
 * manifest, and both answer "unknown" rather than guessing when the manifest
 * cannot be read.
 */
import { engineCovers } from "./engine.js";

export interface ExtensionFacts {
  /** Whether the app's host would run it; `null` when unknown. */
  readonly runnable: boolean | null;
  /** Whether its engine range covers the runtime; `null` when unknown. */
  readonly compatible: boolean | null;
  readonly engineRange: string | null;
  readonly dependencies: readonly string[];
}

export const UNKNOWN_FACTS: ExtensionFacts = Object.freeze({
  runnable: null,
  compatible: null,
  engineRange: null,
  dependencies: Object.freeze([]) as readonly string[],
});

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function factsFromManifest(
  manifest: Record<string, unknown> | null,
  runtimeVersion: string | null,
): ExtensionFacts {
  if (!manifest) return UNKNOWN_FACTS;
  const engines = asRecord(manifest.engines);
  const declared = engines?.vscode;
  const engineRange =
    typeof declared === "string" && declared !== "" ? declared : null;
  const browser = manifest.browser;
  const dependencies = manifest.extensionDependencies;
  return {
    // The app hosts exactly the extensions that ship a browser entry point.
    runnable: typeof browser === "string" && browser.trim() !== "",
    // An extension that declares no engine is one the runtime installs as is;
    // one that declares something this cannot read is unknown, not compatible.
    compatible:
      declared === undefined || declared === null || declared === ""
        ? true
        : engineRange === null
          ? null
          : engineCovers(engineRange, runtimeVersion),
    engineRange,
    dependencies: Array.isArray(dependencies)
      ? dependencies.filter((entry): entry is string => typeof entry === "string")
      : [],
  };
}
