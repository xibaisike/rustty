import table from "./language-extensions.json";

/** VS Code language-id → file extensions, shared with the catalog generator. */
export const LANGUAGE_EXTENSIONS: Readonly<Record<string, readonly string[]>> =
  table;
