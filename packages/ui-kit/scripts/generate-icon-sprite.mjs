#!/usr/bin/env node
/**
 * Generates the SVG icon sprite file from the @remixicon/react bundle.
 *
 * derived from: openchamber/scripts/generate-icon-sprite.mjs @ 2b94db847
 * Adapted for @ttyx/ui-kit: plain Node (no bun), kit paths, and a custom
 * glyph registry for the product's own marks.
 *
 * Usage: pnpm run icons:generate
 *
 * Reads the minified @remixicon/react bundle, extracts SVG path data for all
 * Ri* icons used in src/, and writes src/icon/sprite.ts.
 */

import { readFileSync, writeFileSync, readdirSync, statSync, mkdirSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, "..");
const remixPath = resolve(repoRoot, "node_modules/@remixicon/react/index.mjs");
const outPath = resolve(repoRoot, "src/icon/sprite.ts");

/**
 * Custom product glyphs, keyed by sprite name. Register kit-specific glyphs
 * here; they must use the shared 24x24 viewBox and currentColor so they match
 * Remixicon sizing and theme behavior. Example:
 *   ["brand-mark", `<path fill="currentColor" d="..."/>`],
 */
const customIconData = new Map([
  // The tty app mark (tauri/icons/app-icon.svg) as a monochrome 24x24 glyph:
  // prompt chevron plus cursor block.
  [
    "tty",
    `<path d="M4 5L11 12L4 19" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><rect x="13.5" y="8.5" width="6.5" height="7" rx="1.4" fill="currentColor"/>`,
  ],
]);

const source = readFileSync(remixPath, "utf-8");

// --- Step 1: extract variable → path mapping ---
const varPathMap = new Map();
const varRegex = /(?:[,;]const |\),)([A-Za-z0-9_$]{1,4})=\([{]color:/g;
const varPositions = [];
let m;
while ((m = varRegex.exec(source)) !== null) {
  varPositions.push({
    varName: m[1],
    start: m.index + m[0].length - 1, // first `{` after `=({color:`
  });
}

for (let i = 0; i < varPositions.length; i++) {
  const current = varPositions[i];
  const next = varPositions[i + 1];
  const end = next ? source.indexOf("))," + next.varName + "=(", current.start) : source.length;
  if (end < 0 || end < current.start) continue;
  const segment = source.slice(current.start, end);
  const pathRegex = /\w+\.createElement\("path",[{]d:"([^"]*)"/g;
  let pm;
  const paths = [];
  while ((pm = pathRegex.exec(segment)) !== null) {
    paths.push(pm[1]);
  }
  if (paths.length > 0) {
    varPathMap.set(current.varName, paths);
  }
}

// --- Step 2: extract export mapping ---
const exportRegex = /export[{]([^}]+)[}]/;
const exportMatch = exportRegex.exec(source);
if (!exportMatch) {
  console.error("Could not find export mapping in remixicon bundle");
  process.exit(1);
}

const nameToVar = new Map();
const entries = exportMatch[1].split(",");
for (const entry of entries) {
  const parts = entry.trim().split(" as ");
  if (parts.length === 2) {
    nameToVar.set(parts[1].trim(), parts[0].trim());
  }
}

const remixToSpriteName = (name) => {
  // RiArrowDownSLine → arrow-down-s
  // RiGithubFill → github-fill (keep Fill for fill variants)
  return name
    .replace(/^Ri/, "")
    .replace(/Line$/, "")
    .replace(/([a-z])([A-Z0-9])/g, "$1-$2")
    .replace(/([0-9])([A-Z])/g, "$1-$2")
    .toLowerCase();
};

const spriteNameToRi = new Map();
const hasRemixVariantSuffix = (name) => name.endsWith("Line") || name.endsWith("Fill");
const shouldPreferSpriteCandidate = (current, candidate) => {
  if (!current) return true;
  if (!hasRemixVariantSuffix(candidate) && hasRemixVariantSuffix(current)) return true;
  if (!hasRemixVariantSuffix(current)) return false;
  if (candidate.endsWith("Line") && !current.endsWith("Line")) return true;
  return false;
};

for (const iconName of nameToVar.keys()) {
  const spriteName = remixToSpriteName(iconName);
  const current = spriteNameToRi.get(spriteName);
  if (shouldPreferSpriteCandidate(current, iconName)) {
    spriteNameToRi.set(spriteName, iconName);
  }
}

// --- Step 3: find which icons we actually use ---
const srcDir = resolve(repoRoot, "src");

function nameToRi(kebab) {
  const parts = kebab.split("-");
  let result = "Ri";
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (i > 0 && /^\d/.test(part)) {
      result += part[0].toUpperCase() + part.slice(1);
    } else {
      result += part.charAt(0).toUpperCase() + part.slice(1);
    }
  }
  return result;
}

function findAllSourceFiles(dir) {
  const results = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    try {
      const st = statSync(full);
      if (st.isDirectory()) {
        if (entry === "node_modules") continue;
        results.push(...findAllSourceFiles(full));
      } else if (/\.(tsx?)$/.test(entry) && full !== outPath) {
        results.push(full);
      }
    } catch {
      /* skip */
    }
  }
  return results;
}

const allSrcFiles = findAllSourceFiles(srcDir);
const usedIcons = new Set();
const usedCustomIcons = new Set();
const addKebabIcon = (kebab) => {
  if (customIconData.has(kebab)) {
    usedCustomIcons.add(kebab);
    return true;
  }

  const exactRiName = spriteNameToRi.get(kebab);
  if (exactRiName && !hasRemixVariantSuffix(exactRiName)) {
    usedIcons.add(exactRiName);
    return true;
  }

  for (const suffix of ["Line", "Fill", ""]) {
    const riName = nameToRi(kebab) + suffix;
    if (nameToVar.has(riName)) {
      usedIcons.add(riName);
      return true;
    }
  }

  if (exactRiName) {
    usedIcons.add(exactRiName);
    return true;
  }

  return false;
};

// Consumer-registered names: glyphs no kit source uses itself but a consumer
// (packages/app's canonical icons module) does. Registered here so the
// shared sprite carries them; the kit's own scan cannot see consumer code.
const consumerRegisteredNames = [
  "user",
  "chat-3",
  "file-list-3",
  "moon",
  "sun",
  "information",
  "camera",
  "pencil",
  "delete-bin-6",
  "external-link",
  "layout-column",
  "layout-row",
  "terminal-box",
  // Terminal tab strip (HostTabsRow): the tty app mark on terminal tabs.
  "tty",
  "file-edit",
  "swap-box",
  "save",
  "node-tree",
  "download-2",
  "upload-2",
  // Settings dialog (add-terminal-theme-picker): gear control at the
  // activity bar foot.
  "settings",
  // Context rail (port-context-panel-rail): configure control at the rail
  // foot and the surfaces dialog's row drag handle.
  "equalizer-2",
  "draggable",
  // Surface zones (add-surface-zone-layout): zone frame expand control and
  // the zone-move menu items.
  "fullscreen",
  "fullscreen-exit",
  "layout-left",
  "layout-right",
  "layout-bottom",
  // File icon themes + folder menu (add-file-explorer-folder-menu-and-icon-
  // themes): kind glyphs for the app's icon-theme registry and the folder
  // context-menu actions. No kit component references them itself.
  "file-code",
  "file-text",
  "file-image",
  "file-music",
  "video",
  "archive",
  "file-pdf",
  "file-excel",
  "file-ppt",
  "markdown",
  "braces",
  "file-lock",
  "file-add",
  "folder-add",
  "file-copy",
  // Git branch history and tags (add-git-branch-history-and-tags): row
  // glyphs for tag and commit markers in the Git panel's history tree.
  "price-tag-3",
  "git-commit",
  // Git action menus: discard-all's revert glyph and the stash pop glyph.
  "arrow-go-back",
  "inbox-unarchive",
];
const unresolvedConsumerNames = consumerRegisteredNames.filter(
  (name) => !addKebabIcon(name),
);
if (unresolvedConsumerNames.length > 0) {
  console.error(
    `Unresolvable consumer-registered icon names: ${unresolvedConsumerNames.join(", ")}`,
  );
  process.exit(1);
}

const addIconLiterals = (content) => {
  const iconLiteralRegex = /["']([a-z][a-z0-9-]*)["']/g;
  let literal;
  while ((literal = iconLiteralRegex.exec(content)) !== null) {
    addKebabIcon(literal[1]);
  }
};

function findMatchingBrace(content, openBraceIndex) {
  let depth = 0;
  let quote = null;
  let escaped = false;
  let lineComment = false;
  let blockComment = false;

  for (let i = openBraceIndex; i < content.length; i++) {
    const char = content[i];
    const next = content[i + 1];

    if (lineComment) {
      if (char === "\n") lineComment = false;
      continue;
    }

    if (blockComment) {
      if (char === "*" && next === "/") {
        blockComment = false;
        i++;
      }
      continue;
    }

    if (quote) {
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === quote) {
        quote = null;
      }
      continue;
    }

    if (char === "/" && next === "/") {
      lineComment = true;
      i++;
      continue;
    }

    if (char === "/" && next === "*") {
      blockComment = true;
      i++;
      continue;
    }

    if (char === "\"" || char === "'" || char === "`") {
      quote = char;
      continue;
    }

    if (char === "{") {
      depth++;
    } else if (char === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }

  return -1;
}

const addIconNameFunctionReturns = (content) => {
  const functionRegex = /function\s+\w+\s*\([^)]*\)\s*:\s*IconName(?:\s*\|\s*null)?\s*{/g;
  let match;
  while ((match = functionRegex.exec(content)) !== null) {
    const openBraceIndex = content.indexOf("{", match.index);
    if (openBraceIndex === -1) continue;

    const closeBraceIndex = findMatchingBrace(content, openBraceIndex);
    if (closeBraceIndex === -1) continue;

    const body = content.slice(openBraceIndex + 1, closeBraceIndex);
    const returnRegex = /\breturn\s+["']([a-z][a-z0-9-]*)["']/g;
    let returnMatch;
    while ((returnMatch = returnRegex.exec(body)) !== null) {
      addKebabIcon(returnMatch[1]);
    }
    functionRegex.lastIndex = closeBraceIndex + 1;
  }
};

const addTypedIconNameRecords = (content) => {
  const recordRegex = /:\s*Record<[^>]*IconName[^>]*>\s*=\s*{/g;
  let match;
  while ((match = recordRegex.exec(content)) !== null) {
    const openBraceIndex = content.indexOf("{", match.index);
    if (openBraceIndex === -1) continue;

    const closeBraceIndex = findMatchingBrace(content, openBraceIndex);
    if (closeBraceIndex === -1) continue;

    addIconLiterals(content.slice(openBraceIndex + 1, closeBraceIndex));
    recordRegex.lastIndex = closeBraceIndex + 1;
  }
};

const addIconNameVariableAssignments = (content) => {
  if (!/<Icon\b/.test(content)) return;

  const variableRegex = /\b(?:const|let|var)\s+\w*IconName\b[^=]*=\s*([\s\S]*?);/g;
  let match;
  while ((match = variableRegex.exec(content)) !== null) {
    const initializer = match[1];
    const directLiteral = /^\s*["']([a-z][a-z0-9-]*)["']/.exec(initializer);
    if (directLiteral) {
      addKebabIcon(directLiteral[1]);
    }

    const branchLiteralRegex = /(?:\?\?|[?:])\s*["']([a-z][a-z0-9-]*)["']/g;
    let branchLiteral;
    while ((branchLiteral = branchLiteralRegex.exec(initializer)) !== null) {
      addKebabIcon(branchLiteral[1]);
    }
  }
};

for (const file of allSrcFiles) {
  const content = readFileSync(file, "utf-8");
  // Match RiIcons from @remixicon/react imports
  const iconRegex = /Ri[A-Z][A-Za-z0-9]+/g;
  let im;
  while ((im = iconRegex.exec(content)) !== null) {
    if (nameToVar.has(im[0])) {
      usedIcons.add(im[0]);
    }
  }

  // Scan for <Icon name="..." /> patterns (already-migrated icons)
  const iconNameRegex = /<Icon\b[^>]*\bname=(?:["']([^"']+)["']|{\s*["']([^"']+)["']\s*})/g;
  let nm;
  while ((nm = iconNameRegex.exec(content)) !== null) {
    addKebabIcon(nm[1] || nm[2]);
  }
  // And every literal of a conditional name, e.g. name={pending ? "loader-4" : "gift"}.
  for (const expression of content.matchAll(/<Icon\b[^>]*?\bname=\{([^{}]*)\}/g)) {
    for (const literal of expression[1].matchAll(/["']([a-z][a-z0-9-]*)["']/g)) addKebabIcon(literal[1]);
  }

  // Scan for icon: 'kebab-name' / Icon: 'kebab-name' in object literals.
  const iconPropRegex = /\b[Ii]con:\s*["']([a-z][a-z0-9-]*)["']/g;
  let ip;
  while ((ip = iconPropRegex.exec(content)) !== null) {
    addKebabIcon(ip[1]);
  }

  // Scan JSX props named icon/Icon with a string literal value.
  const iconJsxPropRegex = /\b[Ii]con=(?:["']([^"']+)["']|{\s*["']([^"']+)["']\s*})/g;
  let jp;
  while ((jp = iconJsxPropRegex.exec(content)) !== null) {
    addKebabIcon(jp[1] || jp[2]);
  }

  addIconNameFunctionReturns(content);
  addTypedIconNameRecords(content);
  addIconNameVariableAssignments(content);
  // Shared constants can live outside JSX files and need no naming suffix.
  for (const match of content.matchAll(/\b(?:const|let|var)\s+\w+\s*:\s*IconName\s*=\s*["']([a-z][a-z0-9-]*)["']/g)) {
    addKebabIcon(match[1]);
  }
}

console.log(`Found ${usedIcons.size} unique remixicon names used in source`);

// --- Step 4: build sprite data ---
const iconEntries = [];
for (const iconName of [...usedIcons].sort()) {
  const varName = nameToVar.get(iconName);
  if (!varName) {
    console.warn(`  ⚠ Unknown icon: ${iconName}`);
    continue;
  }
  const paths = varPathMap.get(varName);
  if (!paths || paths.length === 0) {
    console.warn(`  ⚠ No path data for: ${iconName} (var: ${varName})`);
    continue;
  }

  const svgContent = paths.map((d) => `<path d="${d}" fill="currentColor"/>`).join("");

  iconEntries.push({ name: iconName, content: svgContent });
}

for (const iconName of [...usedCustomIcons].sort()) {
  iconEntries.push({ name: iconName, content: customIconData.get(iconName) });
}

// --- Step 5: write sprite.ts ---
const spriteLines = iconEntries
  .map(({ name, content }) => ({
    name: name.startsWith("Ri") ? remixToSpriteName(name) : name,
    content,
  }))
  .sort((left, right) => left.name.localeCompare(right.name))
  .map(({ name, content }) => `  "${name}": \`${content}\`,`);

const spriteContent = `// This file is auto-generated by scripts/generate-icon-sprite.mjs
// Do not edit manually. Run the script to update.

export const iconSpriteData = {
${spriteLines.join("\n")}

} as const satisfies Record<string, string>;
`;

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, spriteContent, "utf-8");
console.log(`\nGenerated sprite data for ${iconEntries.length} icons -> ${outPath}`);
console.log(`   Total sprite size: ${Buffer.byteLength(spriteContent).toLocaleString()} bytes`);
