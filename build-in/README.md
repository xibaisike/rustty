# build-in — built-in appearance catalog

This directory holds the repository's built-in themes and file-icon themes,
the generator that turns them into a machine-readable catalog, and the
generated catalog itself.

```
build-in/
  types.ts                     # Theme source types (ThemeColors, TerminalPalette, …)
  themes/<id>.ts               # theme sources (typed against types.ts)
  themes/index.ts              # the registry: import + listBuiltinThemes()
  icon-themes/<id>/icons.json  # VS Code iconThemes-format manifest
  icon-themes/<id>/icons/**    # the manifest's artwork (svg/png)
  catalog/                     # GENERATED — do not edit by hand
    themes.json                # themes: variants → tokens + terminal palette
    icon-themes.json           # icon themes: resolution rules → glyph ids
    icons/<iconTheme>/<glyph>  # only the referenced glyph assets
```

## Source → generator → artifact

1. Edit sources under `build-in/themes/` or `build-in/icon-themes/`.
2. Run `npm run catalog:generate` (repo root). The generator
   (`scripts/generate-theme-catalog.mjs`) bundles `build-in/themes/index.ts`
   with esbuild, derives each variant's chrome token set with the design kit's
   own math (`packages/ui-kit/scripts/lib/theme-derivation.mjs`), composes the
   terminal palettes, converts every icon manifest, copies the referenced
   artwork, validates everything, and rewrites `build-in/catalog/`.
3. Commit the regenerated `build-in/catalog/` together with the source change.

`npm run catalog:check` regenerates in memory and fails — naming the stale
artifact — when the committed catalog disagrees with the sources, so the two
can never drift apart. Regenerating from unchanged sources is byte-stable.

## Adding a theme

1. Drop a module in `build-in/themes/` that exports a `Theme` (see
   `types.ts`): a stable unique `id`, a display `name`, optional
   `description`, per-variant `colors` (chrome), `terminal` (16 ANSI entries,
   optional cursor/selection overrides), and optional `editorTheme` names.
   Omit `variants.light` for a dark-only theme.
2. Register it in `build-in/themes/index.ts` (import + add to `BUILTIN`).
3. Run `npm run catalog:generate` and commit the result.

You only declare the colors the theme actually sets: unset chrome inputs fall
back to the design kit's per-variant defaults, and derived values (hover,
active, selection, …) are computed from the theme's own colors at generation
time. `terax-default` is special: it inherits the kit's static token blocks
(`inheritsDefaults: true`, `tokens: null`) and carries only terminal palettes.

## Adding an icon theme

1. Drop a directory into `build-in/icon-themes/` containing an `icons.json`
   manifest in VS Code's `contributes.iconThemes` format (`iconDefinitions`,
   `fileNames`, `fileExtensions`, `folderNames`, `folderNamesExpanded`, and the
   `file`/`folder`/`folderExpanded`/`rootFolder`/`rootFolderExpanded` defaults)
   plus the artwork it references.
2. Run `npm run catalog:generate` and commit the result. No code changes are
   needed — the generator scans for `icon-themes/* /icons.json`.

Generation converts the manifest (rule keys are lower-cased, absent defaults
become `null`), prunes unused definitions and unreferenced artwork with a
logged warning, and copies only the referenced glyph assets. `languageIds`
rules are folded into `fileExtensions` through the generator's static
`LANGUAGE_EXTENSIONS` table (VS Code language-id → extensions): an explicit
`fileExtensions` rule always wins over a folded one, two language ids folding
the same extension to different glyphs fail generation, and a manifest
language id missing from the table fails generation — when a new manifest
uses an unknown language id, extend the table in
`scripts/generate-theme-catalog.mjs` (an intentional empty list records a
no-fold id like `plaintext`). `rootFolderNames` and `hidesExplorerArrows` are
dropped with a logged count. Validation fails — naming the icon theme — when
a rule targets an undefined glyph, a referenced asset is missing, or a glyph
id contains a path segment.

## Verification

```
npm run catalog:generate   # regenerate
npm run catalog:check      # fail if build-in/catalog is stale
npm test                   # root vitest: generator validation + drift guard
```
