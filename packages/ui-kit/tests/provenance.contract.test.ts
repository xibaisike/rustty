// Provenance sweep (change add-ui-kit task 7.3; design.md Decision 3: "every
// ported file carries a provenance header"). Auditable re-sync with
// OpenChamber depends on it, so the rule is enforced rather than remembered:
//
//   a file under src/ or scripts/ either names its upstream source
//   (`derived from: openchamber/<path> @ <commit>`, or `Inlined from` for a
//   dependency that was folded in; the dock extraction cites repo-local
//   `ttyx/packages/<path>` upstreams the same way), or is declared
//   kit-authored below with a reason. A new ported file without a header
//   fails; so does a new kit file that is not declared.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(__dirname, "..");

/** Kit-owned files: no upstream counterpart to re-sync against. */
const KIT_AUTHORED: Record<string, string> = {
  "src/index.ts": "the kit's own public entry",
  "src/i18n.tsx": "UiKitProvider seam replacing @/lib/i18n",
  "src/icon/productIcons.tsx":
    "product icon theme context and resolver seam, kit-authored over the sprite Icon",
  "src/lib/device.ts": "inlined UA check replacing @/lib/device",
  "src/styles.css": "style entry composing the ported sheets",
  "src/surfaces/hover-action-row.tsx":
    "surface exemplar, authored from the grammar",
  "src/surfaces/dock/dock-floating-bar.tsx":
    "minimized floating-zone pill bar, kit-authored over the zone frame grammar",
  "src/surfaces/dock/dock-status-bar.tsx":
    "shell bottom status strip, kit-authored over the dock chrome grammar",
  "src/surfaces/dock/dock-output.tsx":
    "output channel panel, kit-authored over the dock chrome grammar",
  "src/surfaces/dock/dock-zone-header.tsx":
    "shared dock zone header title/rename/window controls, kit-authored over the zone frame grammar",
  "src/surfaces/dock/use-minimize-flight.ts":
    "minimize-to-bar ghost flight, kit-authored over the zone frame grammar",
  "src/surfaces/panel-chrome.tsx":
    "surface exemplars, authored from the grammar",
  "src/surfaces/sectioned-panel.tsx":
    "surface exemplar, authored from the grammar (VSCode multi-view sidebar)",
  "src/surfaces/empty-state.tsx": "surface exemplar, authored from the grammar",
  "src/components/tabs.tsx":
    "tab bar built on the kit's Button grammar; no upstream counterpart",
  "src/components/form.tsx":
    "form field scaffolding authored from the kit's field grammar; upstream left this to each app",
  "src/surfaces/file-view/types.ts":
    "file surface data model, shaped on the kit's own types",
  "src/surfaces/git-view/types.ts":
    "git surface data model, shaped on the kit's own types",
  "src/monaco/index.ts": "editor surface exports, kit-authored seam",
  "src/monaco/loader.ts":
    "AMD lazy-load seam authored for the vendored bookmark build",
  "src/monaco/code-editor.tsx":
    "editor surface component, kit-authored over monaco's API",
  "src/monaco/diff-editor.tsx":
    "diff surface component, kit-authored over monaco's API",
  "src/monaco/chrome.tsx": "editor loading/error chrome, kit-authored",
  "src/monaco/editor-header.tsx": "editor header anatomy, kit-authored",
  "src/monaco/breadcrumbs.tsx":
    "VSCode-style editor breadcrumb bar, kit-authored",
  "src/monaco/themes.ts": "token-to-monaco theme bridge, kit-authored",
  "src/monaco/color.ts": "oklch/rgb token-to-hex conversion, kit-authored",
  "src/monaco/monaco-runtime.ts":
    "type-only hub over the generated vendored typings",
  "src/monaco/lsp/client.ts":
    "transport-agnostic LSP client over an injected transport, kit-authored over monaco's API",
  "src/monaco/lsp/index.ts": "LSP submodule exports, kit-authored seam",
  "src/monaco/lsp/jsonrpc.ts":
    "minimal JSON-RPC engine authored for the kit's LSP client",
  "src/monaco/lsp/links.ts":
    "definition-backed import-path link source, kit-authored over monaco's link provider API",
  "src/monaco/lsp/mute.ts":
    "built-in semantic-service mute bookkeeping, kit-authored over monaco's defaults API",
  "src/monaco/lsp/providers.ts":
    "LSP-to-monaco provider bridge and payload conversions, kit-authored over monaco's API",
  "src/monaco/lsp/types.ts":
    "LSP transport/document types and minimal hand-written protocol shapes",
  "scripts/build-monaco.mjs":
    "vendored monaco artifact build pipeline, kit-specific",
  "scripts/check-story-coverage.mjs": "workbench coverage check, kit-specific",
};

/** JSON presets carry their provenance in metadata (JSON has no comments). */
const DATA_FILES = [
  "src/styles/themes/openchamber-light.json",
  "src/styles/themes/openchamber-dark.json",
  "src/styles/themes/ttyx-light.json",
  "src/styles/themes/ttyx-dark.json",
];

// An upstream lives either in the fork's origin or in this repo: change
// extract-dock-layout-into-ui-kit ports the app's dock components into the
// kit, so a repo-local `ttyx/packages/<path>` citation re-syncs just as
// audibly as an `openchamber/<path>` one.
const PROVENANCE =
  /(?:derived from|Inlined from):?\s*(?:openchamber\/|ttyx\/packages\/)\S[^\n]*@\s*[0-9a-f]{7,40}/;
const PROVENANCE_LOOSE = /(?:openchamber\/|ttyx\/packages\/)[^\s,)]+/;

function filesIn(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules") continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...filesIn(full));
    else out.push(full);
  }
  return out;
}

const tracked = [
  ...filesIn(join(root, "src")),
  ...filesIn(join(root, "scripts")),
].map((file) => ({ file, rel: file.slice(root.length + 1) }));

describe("provenance sweep", () => {
  it("covers every source and script file", () => {
    // Guards the sweep itself: nothing outside the two lists may appear.
    const known = new Set([...Object.keys(KIT_AUTHORED), ...DATA_FILES]);
    const unaccounted = tracked.filter(
      ({ rel }) => !known.has(rel) && !/\.(ts|tsx|css|mjs|json)$/.test(rel),
    );
    expect(unaccounted.map((t) => t.rel)).toEqual([]);
  });

  it("names the upstream source and commit in every ported file", () => {
    const ported = tracked.filter(
      ({ rel }) =>
        !Object.keys(KIT_AUTHORED).includes(rel) &&
        !DATA_FILES.includes(rel) &&
        rel !== "src/icon/sprite.ts" &&
        rel !== "src/monaco/monaco.d.ts", // generated verbatim from deps/monaco-editor
    );
    expect(ported.length).toBeGreaterThan(20);

    for (const { rel } of ported) {
      const head = readFileSync(join(root, rel), "utf8").slice(0, 1200);
      expect(head, `${rel} has no provenance header`).toMatch(PROVENANCE);
    }
  });

  it("stamps the generated sprite with its generator", () => {
    const sprite = readFileSync(join(root, "src/icon/sprite.ts"), "utf8");
    expect(sprite).toMatch(
      /auto-generated by scripts\/generate-icon-sprite\.mjs/,
    );
    // The generator, in turn, names its upstream.
    expect(
      readFileSync(join(root, "scripts/generate-icon-sprite.mjs"), "utf8"),
    ).toMatch(PROVENANCE_LOOSE);
  });

  it("stamps the theme presets inside their JSON", () => {
    for (const rel of DATA_FILES) {
      const json = JSON.parse(readFileSync(join(root, rel), "utf8")) as {
        metadata?: { provenance?: string };
      };
      expect(json.metadata?.provenance, rel).toMatch(
        /derived from: openchamber\/\S+ @ [0-9a-f]{7,40}/,
      );
    }
  });

  it("declares kit-authored files with a reason", () => {
    for (const [rel, reason] of Object.entries(KIT_AUTHORED)) {
      expect(reason.length, rel).toBeGreaterThan(10);
      expect(
        tracked.some((t) => t.rel === rel),
        `${rel} is declared but missing`,
      ).toBe(true);
    }
  });
});
