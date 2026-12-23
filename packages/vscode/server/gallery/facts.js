import { engineCovers } from "./engine.js";
const UNKNOWN_FACTS = Object.freeze({
  runnable: null,
  compatible: null,
  engineRange: null,
  dependencies: Object.freeze([])
});
function asRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? value : null;
}
function factsFromManifest(manifest, runtimeVersion) {
  if (!manifest) return UNKNOWN_FACTS;
  const engines = asRecord(manifest.engines);
  const declared = engines?.vscode;
  const engineRange = typeof declared === "string" && declared !== "" ? declared : null;
  const browser = manifest.browser;
  const dependencies = manifest.extensionDependencies;
  return {
    // The app hosts exactly the extensions that ship a browser entry point.
    runnable: typeof browser === "string" && browser.trim() !== "",
    // An extension that declares no engine is one the runtime installs as is;
    // one that declares something this cannot read is unknown, not compatible.
    compatible: declared === void 0 || declared === null || declared === "" ? true : engineRange === null ? null : engineCovers(engineRange, runtimeVersion),
    engineRange,
    dependencies: Array.isArray(dependencies) ? dependencies.filter((entry) => typeof entry === "string") : []
  };
}
export {
  UNKNOWN_FACTS,
  factsFromManifest
};
