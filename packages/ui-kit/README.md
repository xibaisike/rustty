# @ttyx/ui-kit

ttyx's design system: warm OKLCH theme tokens, an elevation/motion/typography
grammar, accessible primitives, a type-safe icon sprite and surface exemplars —
extracted and adapted from OpenChamber's design core, developed and verified in
Storybook independently of any consuming app.

The kit is **source-shipped** (`private`): a consumer's Vite +
Tailwind 4 pipeline compiles its TypeScript and generates its CSS. The one
exception is the monaco editor artifact: `dist/monaco/` holds the prebuilt,
gitignored static bundle the editor subpath lazy-loads (built by
`pnpm run build:monaco` from the vendored repo in `deps/monaco-editor`; see
[Editor surface](#the-editor-subpath-monaco) below). Every ported
file names the upstream source and commit it came from;
`pnpm test` enforces that (see [Provenance](#provenance)).

---

## Commands

Run from `packages/ui-kit/`:

| Command | What it does |
| --- | --- |
| `pnpm install` | installs the kit's own dev deps (the kit is a standalone pnpm project, like `packages/app`) |
| `pnpm run typecheck` | `tsc --noEmit` over `src/`, `tests/`, `stories/`, `.storybook/` |
| `pnpm test` | vitest: unit tests, contract tests (tokens, typography, utilities, sprite, provenance, workbench) |
| `pnpm run test:consumer` | builds `tests/consumer-fixture/` and asserts the emitted CSS + the peer-dependency contract |
| `pnpm run storybook` | the workbench on <http://localhost:6006> |
| `pnpm run build-storybook` | static workbench into `storybook-static/` |
| `pnpm run storybook:coverage` | every component the entry exports must have a story |
| `pnpm run icons:generate` | regenerates `src/icon/sprite.ts` from the icon names used in `src/` |
| `pnpm run tokens:generate` | regenerates `src/styles/tokens.generated.css` from the bundled presets |
| `pnpm run build` | `build:styles` + `build:monaco` |
| `pnpm run build:monaco` | builds the vendored monaco repo and refreshes `dist/monaco/vs` + `src/monaco/monaco.d.ts` (add `-- --skip-build` to reuse an existing deps build) |

Checklist for a change here: `pnpm run typecheck && pnpm test && pnpm run
storybook:coverage && pnpm run build-storybook`.

---

## Using the kit from an app

Requires **React 19** and **Tailwind 4**. Three steps:

### 1. Depend on it by path

```jsonc
// packages/app/package.json
{ "dependencies": { "@ttyx/ui-kit": "link:../ui-kit" } }
```

```bash
pnpm install
```

The kit's `react`, `react-dom` and `tailwindcss` are peer dependencies, so they
resolve from the consumer and there is no duplicate React. A packed/registry
install *refuses* an incompatible major (`pnpm run test:consumer` proves both
directions); note that a `link:` **directory** install does not evaluate peers,
so keep the majors matched yourself.

`tests/consumer-fixture/` is this exact setup as a runnable example.

### 2. Import the style entry, and let Tailwind scan the kit

In the app's own stylesheet:

```css
/* Tailwind 4 through the kit's single sheet: preflight, tokens, the scrollbar
   preset, typography, utilities, and the kit's own @source. */
@import "@ttyx/ui-kit/styles.css";

/* The kit ships source, so its class strings must be in the consumer's scan. */
@source "../node_modules/@ttyx/ui-kit/src";
```

Skip the `@source` line only if your Tailwind setup already follows the link.
Without it the primitives render **unstyled and silently** — `@utility` classes
are never emitted, so nothing errors.

### The editor subpath (monaco)

Text editing surfaces come from a separate subpath so importing the barrel
never pulls editor code:

```tsx
import { CodeEditor, DiffEditor, loadMonaco } from "@ttyx/ui-kit/monaco";
```

The monaco runtime itself is **not** compiled from kit source and never
enters the consumer's bundle: on first mount the components lazy-load the kit's
prebuilt AMD artifact (`dist/monaco/`) through `loader.js`. Two obligations
fall on the consumer:

1. **Build the artifact once per checkout**, in the kit:

   ```bash
   pnpm run build:monaco         # full rebuild of deps/monaco-editor, then copy
   pnpm run build:monaco -- --skip-build  # reuse the existing deps build
   ```

   This refreshes `dist/monaco/vs/` (gitignored; ~25 MB: editor, language
   services, workers, per-language chunks — the loader fetches them on
   demand, so sessions that never open an editor download none of it) and
   regenerates `src/monaco/monaco.d.ts` (committed, so typechecks work
   without a deps build).

2. **Serve `dist/monaco` from your app origin.** The components resolve
   `<document.baseURI>monaco/vs/` by default (works under `base: './'` and
   subdirectory installs) and a `monacoBase` prop overrides it per mount.
   The reference recipe is the one local Vite plugin in
   `packages/app/vite.config.ts` (`monacoStaticAssets`): a dev/preview
   middleware answering `GET …/monaco/*` from the kit's dist + a
   `closeBundle` copy into the app's own `dist/monaco`, plus a fail-fast
   error naming `build:monaco` when the artifact is missing. Both of the
   app's hosts — the ttyd static server (`-D`) and Tauri (`frontendDist`) —
   then serve the assets with no server code changes.

`CodeEditor` takes `value`, `language`, `readOnly`, `onChange`, `onSave`;
`DiffEditor` takes `original`, `modified`, `language`, `unified` (default
single-pane inline layout), `readOnly`. Both are props-in/callbacks-out like
every kit surface — they issue no requests themselves. Their themes are
derived from the kit tokens and follow the root `.dark` toggle automatically
(step 3 below). Chrome strings (loading/error states) join the kit's i18n
seam under `strings.editor`.

Both can wear a header row above the canvas, and it is caller-supplied
anatomy like the rest of the kit: `path` renders the document as crumbs
(reusing `FilePathHeader`, with `rootLabel`, `pathCandidates` for same-named
files, and `onPathNavigate` to make the crumbs buttons), `dirty` paints the
unsaved marker, `actions` is a list of icon buttons (`EditorAction`: `id`,
sprite `icon` or element, `label`, `onSelect`, `disabled`, `toggled`,
`primary`), `headerExtra` takes any node that is not a button, and `banner`
seats the caller's own notice row under the header. `CodeEditor` adds a
built-in save action when `onSave` is set — `saveAction` restates it,
`saveAction: false` drops it, and an action of your own with `id: "save"`
replaces it. The row stays up while the runtime loads and when it fails: the
skeleton and the error state cover the canvas, not the header. `EditorHeader`
is exported for a caller that shows the same document without an editor
mounted (a binary diff, a failed fetch).

```tsx
<CodeEditor
  value={text}
  language="rust"
  path="src/main.rs"
  dirty={dirty}
  onChange={setText}
  onSave={save}
  actions={[{ id: "copy", icon: "file-2", label: "Copy path", onSelect: copyPath }]}
  banner={conflict ? <ConflictBar /> : null}
/>
```

### 3. Own the theme class

The kit toggles nothing. Light theme applies at `:root` by default; add
`class="dark"` on the root element (or `documentElement.classList.toggle("dark")`)
and every component restyles from the token swap alone. While swapping, put
`oc-theme-switching` on the root for one frame to suppress the cross-fade:

```ts
document.documentElement.classList.add("oc-theme-switching");
document.documentElement.classList.toggle("dark", isDark);
requestAnimationFrame(() => document.documentElement.classList.remove("oc-theme-switching"));
```

For a right-to-left app, set `dir="rtl"` on the root **and** pass
`direction="rtl"` to `UiKitProvider`; the start/end utilities, the hover-action
mask and the directional icons mirror accordingly.

### Scrollbars

Every scroller under the kit gets the **chrome scrollbar preset** from
`styles/scrollbars.css`: a thin, token-driven native bar (`--oc-scrollbar-thumb`
flips its ink between light and dark), and — on the `ScrollableOverlay`
surfaces — a floating overlay `thumb` painted by `OverlayScrollbar` instead:
fades out after activity, reveals on hover, and drag-scrolls.

```tsx
import { OverlayScrollbar, ScrollableOverlay, UiKitProvider } from "@ttyx/ui-kit";

<UiKitProvider alwaysShowScrollbars>{/* app-wide: thumbs stay visible */}</UiKitProvider>

// ScrollableOverlay mounts the overlay on its scroller automatically.
<OverlayScrollbar containerRef={scrollerRef} alwaysVisible={false} disableHorizontal />
```

`alwaysVisible` per component overrides the provider flag; the kit reads the
element's `dir` for RTL thumb geometry (`isRightToLeft`). `.overlay-scrollbar-wrapper`
reserves the thumb's gutter from the overflow state; add
`overlay-scrollbar-wrapper--stable-gutter` where content crosses that threshold
constantly.

### Strings

Wrap the tree in the provider when you need non-English chrome. Overrides are
partial — anything you do not name keeps its English default:

```tsx
import { UiKitProvider, Button } from "@ttyx/ui-kit";

<UiKitProvider
  strings={{
    close: "Schließen",
    cancel: "Abbrechen",
    errorBoundary: { title: "Etwas ist schiefgelaufen" },
  }}
  direction="ltr"
>
  <App />
</UiKitProvider>;
```

Components work without a provider at all (English, `ltr`).

### Icons

```tsx
import { Icon } from "@ttyx/ui-kit";

<Icon name="check" className="size-4" />;
```

Icon names are a type: `IconName` is the key set of the generated sprite.

1. write `<Icon name="the-name" />` (kebab-case Remixicon name, or a custom
   glyph registered in `scripts/generate-icon-sprite.mjs`),
2. run `pnpm run icons:generate`,
3. the glyph is in the sprite and `tsc` accepts the name; anything else fails.

The script scans `src/` and emits only the glyphs in use — the sprite stays
lean, and a leftover glyph disappears on the next run. The sprite injects once
on the first icon mount; late additions (HMR) append their own symbol.

---

## Surfaces

`src/surfaces/` holds the composed layer: the small exemplars (`PanelChrome`,
`Toolbar`, `HoverActionRow`, `EmptyState`) and the two view surfaces —
`FileView` (a workspace tree beside a pane) and `GitView` (changed paths beside
a diff). Surfaces are **the reference implementations** for a consuming app:
they wear the same tokens and primitives as everything else, and they own no
data.

**Controlled, always.** State comes in through props and intent goes out
through callbacks. A surface never fetches, never subscribes, and never keeps
the caller's state:

```tsx
import { FileView } from "@ttyx/ui-kit";

<FileView
  nodes={nodes}                     // FileNode[]: children === undefined → not loaded yet
  expandedPaths={expanded}
  selectedPath={selected}
  pendingPaths={pending}            // the paths whose children are in flight
  state={{ status: "ready" }}       // or "loading" | { status: "error", message }
  path={selected ?? ""}             // the header's located path
  rowActions={(node) => [
    { id: "open", label: "Open", onSelect: () => open(node) },
    { id: "delete", label: "Delete", destructive: true, onSelect: () => remove(node) },
  ]}
  onToggle={(node, open) => setExpanded(open)}
  onActivate={(node) => open(node)}
  onSelect={(node) => setSelected(node.path)}
  onRequestChildren={(node) => load(node.path)}
>
  {/* the pane: an editor, a preview, anything the app owns */}
  <MyEditor path={selected} />
</FileView>;
```

```tsx
import { GitView } from "@ttyx/ui-kit";

<GitView
  repository={{ state: "ready", repository: "ttyx", branch: "main", ahead: 1 }}
  changes={changes}                 // GitChange[]: path, states, optional porcelain columns
  expandedDirectories={expandedDirs}
  selectedPath={selected}
  pendingPaths={mutating}
  message={message}
  commit={{ status: "blocked", reason: "Stage a change to commit" }}
  onSelect={(change) => setSelected(change.path)}
  onAction={(change, action) => mutate(change, action)} // "stage" | "unstage" | "discard"
  onMessageChange={setMessage}
  onCommit={commitNow}
>
  {/* the diff pane */}
  <MyDiff path={selected} />
</GitView>;
```

**The panes are injected.** The kit ships no editor, no preview and no diff
renderer — no CodeMirror, no shiki, no `@pierre/diffs`. `FileView`'s children
fill the content region, `GitView`'s fill the diff region, and each region
scrolls on its own. A surface that owns a pane would own its runtime too.

**Parts, not only the whole.** `FileTree`, `FileTreeRow`, `FileTreeRowMenu`,
`FileTreeOverflowMenu`, `FilePathHeader`, `GitChangesPanel`, `GitChangeRow`,
`GitCommitBox` and the three `Git*State` components are exported on their own,
so a sidebar can take the tree without the split.

**Copy.** The surfaces read the `fileView` and `gitView` groups from
`UiKitProvider` (partial overrides, English defaults, nested records such as
`gitView.change` replaced whole):

```tsx
<UiKitProvider strings={{ gitView: { staged: "Précommité", change: { … } } }}>
```

Lazy-load bookkeeping is the caller's: the surface only renders
`pendingPaths`, and the coalescing rule that decides them (`DirectoryRequests`,
ported from upstream at `src/surfaces/file-view/directory-requests.ts`, kept
internal for now) stays with whoever reads the workspace.

---

## The workbench

`pnpm run storybook` opens the kit with a **Theme** switch in the toolbar
(Light / Dark) that flips `.dark` on the preview root — the same mechanism a
consuming app owns.

Manual check when you add a story: open any story, switch the toolbar theme,
and confirm the whole canvas restyles (tokens swap, elevation re-calibrates,
glass tiers stay legible) **without a page reload**. `pnpm run
build-storybook` proves the workbench compiles; `pnpm run storybook:coverage`
proves no exported primitive is unshown.

Groups: **Foundations** (Colors, Typography, Elevation, Motion, Glass, Icons),
**Primitives** (one file per shipped component, covering its variants and
sizes), **Surfaces** (HoverActionRow, PanelChrome, Toolbar, EmptyState, and the
`FileView`/`FileTree` and `GitView`/`GitChangesPanel`/`GitCommitBox` fixtures —
populated, pending, empty and error, with a worked holder that owns expansion,
selection and mutation state through callbacks).

---

## Layout

```
src/
  styles.css          the one sheet consumers import
  styles/             tokens.css, scrollbars.css, typography.css, utilities.css, tokens.generated.css, themes/
  lib/                cn, device, clipboard, ime, layout-animation, path-utils
  i18n.tsx            UiKitProvider (strings + direction + scrollbar preference)
  icon/               Icon.tsx, icons.ts, sprite.ts (generated)
  components/         primitives
  surfaces/           exemplars (panel-chrome, hover-action-row, empty-state)
                      + file-view/ and git-view/ (the composed view surfaces)
  index.ts            public entry
scripts/              icon sprite generator, token generator, story coverage check
stories/              Foundations / Primitives / Surfaces
.storybook/           workbench config
tests/                unit + contract tests, consumer-fixture/
```

## Provenance

Every ported file carries `derived from: openchamber/<path> @ <commit>` (or
`Inlined from …` for a dependency folded into the kit). `tests/provenance.contract.test.ts`
sweeps `src/` and `scripts/`: a file either names its upstream source and
commit, or is declared kit-authored with a reason. Re-syncing with OpenChamber
is a diff against those headers.

## Deliberately not in v1

- OpenChamber's chat-only scrollbar rules (`[data-scrollbar="chat"]`,
  `.chat-scroll`): app chrome, not kit grammar. `OverlayScrollbar` itself
  **is** in the kit — `ScrollableOverlay` mounts it by default, and the store
  visibility flag became the `UiKitProvider` `alwaysShowScrollbars` seam plus
  the per-component `alwaysVisible` prop (see "Scrollbars").
- `text` — its animated variants import `motion/react`, a runtime the kit does
  not carry. Nothing else in the kit needs motion.
- OpenChamber's surface *runtimes*. `FileView` and `GitView` port the anatomy
  of upstream's Files/Git views (change `add-file-git-surfaces`), and nothing
  else: no `@/stores`, no `runtimeFetch`, no `@openchamber/sdk`, no CodeMirror,
  no shiki, no `@pierre/diffs`. The editor, preview and diff panes are injected
  as children, file search and markdown/HTML/JSON preview are not surfaces'
  business, and the git surface has no history graph, branch switcher, stash or
  conflict dialogs yet. The Terminal view stays out entirely.
- Store-driven app chrome. Consuming the kit in `packages/app` (React 19 +
  Tailwind 4 migration, the IA re-skin) is the follow-up change.
