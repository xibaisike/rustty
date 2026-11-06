// Maps a workspace path to a monaco language id for the kit editor surfaces.
// Replaces the old CodeMirror mode list: monaco ships ~90 basic language
// contributions plus smart services (ts/json/css/html), so this map aims for
// breadth — syntax chips for anything monaco knows, exact ids so smart
// services (typescript, json, css, html) engage too. Unknown extensions stay
// undefined (plain text).

const EXTENSION_TO_LANGUAGE: Record<string, string> = {
  js: "javascript", jsx: "javascript", mjs: "javascript", cjs: "javascript",
  ts: "typescript", tsx: "typescript", mts: "typescript", cts: "typescript",
  json: "json", map: "json",
  md: "markdown", markdown: "markdown",
  py: "python", pyi: "python",
  rs: "rust",
  sh: "shell", bash: "shell", zsh: "shell", ksh: "shell",
  css: "css", scss: "scss", less: "less",
  html: "html", htm: "html",
  xml: "xml", svg: "xml", xsd: "xml",
  yml: "yaml", yaml: "yaml",
  go: "go",
  java: "java", kt: "kotlin", kts: "kotlin", scala: "scala",
  c: "cpp", h: "cpp", cc: "cpp", cpp: "cpp", cxx: "cpp", hpp: "cpp",
  cs: "csharp",
  rb: "ruby",
  php: "php",
  sql: "sql",
  r: "r",
  lua: "lua",
  pl: "perl", pm: "perl",
  swift: "swift",
  dart: "dart",
  graphql: "graphql", gql: "graphql",
  ini: "ini", properties: "ini", cfg: "ini", env: "ini",
  ps1: "powershell", psm1: "powershell",
  bat: "bat", cmd: "bat",
  fs: "fsharp", fsi: "fsharp",
  vb: "vb",
  tf: "hcl", tfvars: "hcl", hcl: "hcl",
  dockerfile: "dockerfile",
  sol: "solidity",
};

const BASENAME_TO_LANGUAGE: Record<string, string> = {
  dockerfile: "dockerfile",
  containerfile: "dockerfile",
  "docker-compose.yml": "yaml",
  "docker-compose.yaml": "yaml",
};

/** Monaco language id for a workspace-relative path, or undefined for plain text. */
export function monacoLanguageForPath(path: string): string | undefined {
  const basename = path.split("/").pop()?.toLowerCase() ?? "";
  const byName = BASENAME_TO_LANGUAGE[basename];
  if (byName) return byName;
  const extension = basename.includes(".")
    ? (basename.split(".").pop() ?? "")
    : "";
  const language = EXTENSION_TO_LANGUAGE[extension];
  if (language) return language;
  return basename === "" ? undefined : "plaintext";
}
