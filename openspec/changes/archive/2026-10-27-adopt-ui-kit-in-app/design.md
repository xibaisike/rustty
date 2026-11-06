# Design

## Context

Two sibling packages diverged. `packages/ui-kit` (`@ttyx/ui-kit`) is a source-shipped design system: OKLCH semantic tokens with a `.dark` root-class theme mechanism, accessible primitives, a generated icon sprite, and controlled view surfaces (`FileView`/`FileTree`, `GitView`) — verified in Storybook and proven consumable by `tests/consumer-fixture`, which is the kit's executable consumer contract (React 19 + Tailwind 4 peers, single-sheet import, `@source` scan). `packages/app` (`ttyd-app`) is a React 18 Vite app with 1,793 lines of SCSS across 8 sheets, hand-written hex `--color-*` tokens flipped by a `data-theme` attribute, a hand-rolled Modal, lucide-react icons, and hand-rolled panels (file explorer, git, info, sessions) whose data stores (`TreeStore`, `WatchHub`, `GitQueryStore`) are sound and worth keeping. See `proposal.md` for motivation.

Constraints that shape the approach:

- The kit's peer floor is React 19 + Tailwind 4; the app has no Tailwind at all, so foundations precede any kit import.
- The app's shell is Lumino (`DockPanel`, tab bars, `ReactWidget` bridge); the kit ships no dock. Lumino renders plain DOM, so its chrome is styleable from tokens but not portable to kit parts.
- `openspec/specs/file-explorer` fixes the explorer's observable behavior — including per-directory cursor pagination with a "load more" affordance and per-node inline error with retry — which the kit's `FileTree` does not model natively (it has `rowActions`, `onRequestChildren`, lazy `children === undefined`, and an `other` node type, but no footer-row or per-node error slot).
- The in-flight `support-light-dark-theme` change (2 e2e/build tasks left) is written against today's `data-theme` mechanism and lands first.
- All 17 Playwright specs must stay green; ~100 of their locators are class-based (`.session-item` ×35, `.lm` ×46, `.ttyd-activitybar` ×13, `.info-panel` ×13, `.lucide-*` …), and only locators tied to ported DOM need to change.

## Goals / Non-Goals

**Goals:**

- Kit consumable end-to-end in the app's real pipeline, wired exactly like the proven fixture.
- One token world, one theme mechanism, one icon runtime — with a bridge commit that restyles un-ported panels immediately instead of leaving hex islands.
- Every ported panel loses its SCSS sheet in the same change-unit; no DOM is ever styled by both worlds.
- Explorer and git ports preserve their spec'd observable behavior verbatim (the e2e suite is the acceptance bar).

**Non-Goals:**

- No changes to `packages/ui-kit` sources. If a kit seam proves inadequate (see D6), the escalation is a separate kit change.
- No port of Lumino dock/tab behavior, the xterm runtime, or CodeMirror — they are injected panes and app chrome.
- No visual redesign beyond what the kit's design language brings; panel IA stays as-is.
- No new user-facing features; `add-resource-monitor-panel` is re-scoped elsewhere to be born on the kit.

## Decisions

**D1 — Consumer wiring mirrors `tests/consumer-fixture` exactly.**
`"@ttyx/ui-kit": "file:../ui-kit"` in `package.json`; the app's root stylesheet does `@import "@ttyx/ui-kit/styles.css";` plus `@source "../node_modules/@ttyx/ui-kit/src";`; `@tailwindcss/vite` added to `vite.config.ts`. The kit ships TS source, so Vite compiles it; the fixture proves this needs no extra config. Why: the kit's known failure mode is *silent* unstyled `@utility` classes when the scan misses kit sources — there is no error to catch, so deviation from the proven wiring is pure risk. Alternative (packed/registry install) is refused by the kit's design (private, source-shipped).

**D2 — React 19 lands first, as its own green change-unit.**
Bump `react`/`react-dom` + `@types/*` to 19, run the full suite, stop. Evidence the bump is cheap: `main.tsx` already uses `createRoot`; `@testing-library/react` 16.3 supports 19; no `react-dom/test-utils` imports, no legacy `ReactDOM.render`, no function-component `defaultProps`; the heavy dependencies (xterm, CodeMirror, Lumino, trzsz, zmodem.js, file-saver) are framework-agnostic. Alternative (compat shims under React 18) does not exist for a peer floor of 19.

**D3 — `theme.ts` stays the source of truth; it now drives the kit's class mechanism.**
The `useSyncExternalStore` theme store, system-preference initialization (`application-theme`, support-light-dark-theme), and the xterm hex palettes are untouched. A subscription at the app root toggles the kit's dark class on the root element and adds `oc-theme-switching` for one frame during a swap. The `data-theme` attribute and the `[data-theme="light"]` SCSS block die with the bridge (D4). Terminal palettes stay concrete hex in `theme.ts` — the terminal runtime requires RGB values, not CSS variables, so this is a boundary, not an omission.

**D4 — Token bridge at `:root`, full mapping committed up front.**
The app's remaining root stylesheet defines each `--color-*` as an alias to its kit token, then panels stop referencing hex at all:

```
--color-canvas       -> --background
--color-panel        -> --card            (activity rails: --sidebar set)
--color-surface      -> --secondary
--color-surface-hover-> --interactive-hover
--color-input        -> --input
--color-status       -> --secondary
--color-border       -> --border
--color-border-strong-> --interactive-border
--color-text         -> --foreground      (per-surface foregrounds where relevant)
--color-text-muted   -> --muted-foreground
--color-text-subtle  -> --muted-foreground
--color-accent       -> --primary
--color-accent-hover -> --primary-hover
--color-on-accent    -> --primary-foreground
--color-danger       -> --destructive
--color-warning      -> --status-warning
--color-selection    -> --interactive-selection
--color-backdrop     -> glass tokens (--oc-glass-*)
```

Two accepted semantic shifts: the app's 3-level text hierarchy flattens to the kit's 2 (subtle == muted), and `panel` splits into `--card` for panels vs the `--sidebar` set for rails — which is an upgrade, since the kit ships a dedicated sidebar token group. Why bridge-first: every un-ported panel restyles to the kit palette in one commit, so the mid-migration app looks coherent and the mixed period is visually undetectable. Alternative (port each panel with its own token swap) leaves hex islands for weeks and keeps two token worlds alive throughout.

**D5 — Port order small → structural, sheet dies with its port.**
1. Modal → `Dialog` + `useConfirmDialog` (81-line sheet; end-to-end proof of the pipeline on the smallest surface).
2. `icons.tsx` → kit `Icon` sprite: map 27 lucide names to Remixicon equivalents, run `icons:generate`; the four files importing lucide directly (FileExplorerPanel, FileSearchPanel, GitPanel, GitDiffViewer) are swept with their own ports.
3. Sessions panel (465-line sheet) then Info panel (380): `PanelChrome`, `Toolbar`, `HoverActionRow`, `EmptyState`, `Skeleton` over the existing data hooks.
4. GitPanel → `GitView` (`GitChangesPanel` + `GitCommitBox` + state components) via a store→`GitChange[]` adapter; `GitDiffViewer` injected as the diff-pane child; `git.scss` dies.
5. FileExplorerPanel → `FileView`/`FileTree` (D6); `filesystem.scss` dies.
6. FileSearchPanel and welcome screen: primitives + tokens restyle.
Rationale: each step is independently green and revertible; surfaces (4, 5) come after the pipeline is proven on cheap targets. Alternative (surfaces first for maximal early value) risks debugging Tailwind wiring inside the hardest port.

**D6 — Explorer affordances compose from sentinel rows; kit stays untouched.**
Cursor pagination and per-node errors have no native slot in `FileTree`, but the exported seams can express both without kit changes: the app appends sentinel `type: "other"` child nodes — a `load-more` row beneath a paginated directory (activation intercepted in the app's `onActivate` by sentinel path, e.g. `!load-more:<dir>`, triggering the next page fetch) and an `error` row beneath a failed directory carrying the message with a Retry `rowAction`. Expansion/selection state, `pendingPaths`, and `onRequestChildren` map directly onto `TreeStore`/`WatchHub` behavior (collapse-preserves-cache maps to `children` staying defined). If sentinel rows prove strained during implementation (e.g. rows need affordances `rowActions` can't render inline), the escalation is a *separate* kit change adding a first-class row-slot seam — explicitly out of scope here. The file-explorer scenarios ("load more" while a continuation cursor exists; inline error + retry without discarding loaded directories) remain the acceptance bar either way.

**D7 — Git composition: adapter, not store surgery.**
`GitQueryStore`'s status shape maps to `GitChange[]` (path, states, optional porcelain columns — the kit already types these) in a small pure adapter module; `GitView` props (`repository`, `changes`, `expandedDirectories`, `pendingPaths`, `message`, `commit.status`) are all store-derivable. Stage/unstage/discard/commit intents route through the kit's callbacks back into the store. The diff pane stays `GitDiffViewer`, injected as a child — the kit's designed seam for pane content it deliberately doesn't own.

**D9 — Git panel composes the kit's *parts*, not `GitView` (apply-time revision of D7/8.2, user-approved).**
The implementation showed D7's assumptions don't hold for this app: the diff is already the dock's own widget (`openOrFocusWidget("git-diff")`), the git service is deliberately read-only for history (no commit **or** stage/unstage/discard endpoints — only stash), and the panel's Branches/Stashes tabs are spec'd features the `GitView` split has no slots for. Per the kit README's "parts, not only the whole" seam, the Changes tab adopts `GitChangesPanel` (grouped staged/unstaged/untracked collapsible trees, controlled selection/expansion, `onSelect` → open the dock diff, no `onAction`) plus the `Git*State` frames for clean/no-repo/error; the tab strip keeps its `role="tab"` semantics restyled with kit primitives; **no `GitCommitBox`** (a permanently-blocked commit box is invented chrome). The observable IA change — the flat-list↔tree toggle replaced by the kit's grouped trees — is the surface swap itself, and `git-manager.spec`/`git-responsive.spec` are updated to the grouped semantics (task 8.2's "update e2e locators" clause). `git.scss` dies with the port, including `GitDiffViewer`'s classes → utilities.

**D8 — E2E sweep rides with each port.**
As a panel's DOM changes, its specs' locators convert to roles/accessible names (the kit's primitives and surfaces expose proper ARIA: `role="tree"`, `treeitem`, named buttons); `.lm-*` and `.xterm-*` locators stay untouched (that DOM doesn't change). A final audit task sweeps any class locator left pointing at ported DOM. Alternative (one big e2e pass at the end) breaks the suite between ports — unacceptable, per-port green is the rule.

## Risks / Trade-offs

- [Kit renders silently unstyled if the scan misses kit sources] → D1 mirrors the fixture exactly; first visual smoke check in dev is an explicit gate in the tasks, before any panel port starts.
- [Bridge commit shifts the palette of un-ported panels] → accepted deliberately (D4): the shift is toward the target design; un-ported panels still read semantic tokens, so nothing becomes illegible, and every subsequent port removes the residual indirection.
- [React 19 surprises in a transitive dependency] → pre-bump audit is done (D2 evidence); the bump is a single isolated change-unit, trivially revertible; per-dep fixes (if any) are small patches on top.
- [Tailwind preflight interacts with residual SCSS] → mitigated structurally: the no-dual-styling rule means preflight and app SCSS never style the same subtree; residual sheets only touch Lumino/activity/xterm DOM the kit doesn't reach.
- [`FileTree` can't express an explorer affordance] → sentinel-row composition (D6) is designed against exported seams; escalation path (separate kit change) is named up front so it can't silently expand this change's scope.
- [~100 class-based e2e locators churn] → per-port conversion (D8) keeps every spec green at its port; the final audit is a task with a hard gate, not a follow-up.
- [session.scss is the largest sheet and hides unknown structure] → ported fourth with the pattern already proven on modal/icons; if it splits into sub-steps during apply, the tasks allow it without reopening planning.
- [shell.spec's 4 OSC-133 erase tests fail from a pre-existing app bug — user-accepted known-failure] → `eraseOutput()` splices from `markerLine + 1` (marker-row preservation) while the spec expects the output line at the marker row erased, so `R erases output between C and R`, `R erases multi-line output`, `second C replaces first`, and `R works after terminal resize` fail on any machine with this code, independent of React 19 and the kit (verified: 3/7 pass after the `?rendererType=dom` e2e sweep; the app boots clean under React 19 with no console errors). Accepted at apply time as known pre-existing failures: every "e2e green" gate in this change means *all specs pass except these 4*, and they must not regress further. Fixing the erase semantics is terminal-feature work outside this re-skin.
- [Task 3.3 audit scope, apply-time] → Surviving chrome was tokenized in the audit: session.scss badge/outline stragglers (old `#5ea702`/`#cfae00` token hex) → bridged tokens; xterm.scss navigator markers → `--status-success`/`--status-info`; GitDiffViewer diff colors → `--destructive`/`--status-success`. Hex still present at this checkpoint is owned by later tasks and re-audited at the end-state gates (10.3/11.1): filesystem.scss badge/syntax hex dies with its sheet in 9.2, WelcomePage.scss's illustration fill is decided in 10.2. Exempt alongside `theme.ts`'s terminal palettes: terminal-runtime colors drawn inside the terminal viewport (DanmakuOverlay, jumpIndicator, overlay addon) and elevation shadow ink (`rgba(0,0,0,…)`) — the kit's own raised grammar renders literal black shadows.
- [E2E known-failing set beyond the shell-4, apply-time] → `file-explorer.spec.ts`'s "follows an active cwd and returns to the fixed root outside the workspace" exercises the server-pushed session-metadata cwd chain (OSC-7 → Rust `osc7.rs` → metadata frame → `cwdBySession`), which is the *unverified open work of two in-flight changes* (`add-session-metadata` task 6.1, `align-file-explorer-with-session-cwd` task 4.2) — it fails on this machine independent of the re-skin. This change made the test portable so it is runnable the moment that chain lands: dynamic workspace paths derived from `process.cwd()` (it hard-coded the author's `/workspaces/ttyx`), toggle-aware rail helpers (rail icons *collapse* the active panel — the test predated the dual-sidebar layout that moved Files to the right rail), and a 20s budget for its composite flow. `git-manager.spec.ts:72` passes standalone and fails only when run after the cwd test's session debris — same root cause. "E2e green" gates in this change therefore mean: every spec passes standalone, except the shell-4 erase tests and the cwd test (plus its downstream ordering effect on git-manager in combined runs). The same cwd chain makes `dual-sidebar.spec.ts:173`'s info-acceptance assertion flake under load (passes standalone in ~2s — the chain works when the machine is quiet). `session.spec` additionally got load-hardening: 8s expect / 15s describe budgets, name-based row clicks (the server's session list is map-ordered and can flip between polls), `waitForTerminal` now detects the sidebar via `.ttyd-sidebar-panel` (the ported class it keyed on no longer exists) and waits for a *visible* screen.

- [Task 10.3 selector audit outcome, apply-time] → All e2e class locators that targeted ported DOM are converted to roles/accessible names/`data-*` hooks (`helpers.createSession` → textbox "Session name"/button "New"; session row clicks → the row's name button, since `listitem` has no name-from-content; `.info-panel` → `[data-section="session"]`; `.filesystem-panel` → tree "Workspace files"; cwd warning → its text; welcome → heading/text; `.git-panel`/`.git-diff__content` → region roles / `data-testid`). Per-file standalone ledger: green — activity-bar 15/15, api 6/6, dual-sidebar 5/5, git-manager 2/2, git-responsive 1/1, process-port-panel 1/1, reconnect-viewport 2/2, seed 1/1, session 9/9, file-explorer 3/4 (the recorded cwd test). Known-failing sets beyond the recorded ones, all pre-dating the re-skin and verified against the pre-change baseline (worktree at `76a6617`): `shell` erase-4 (recorded above), `dockpanel.spec` (9 fail now / 10 failed at baseline — assertions written for the June dock-tab Sessions layout and the vanished placeholder widget, which `add-right-panel`/`dual-sidebar` replaced; the current tree is net better than baseline), `commandHistory.spec` (8 at baseline too — the unfinished `add-on-demand-terminal-history` change, 15/24), `ink/ink1`/`ink2` (fails at baseline — fixture sub-project not installed here + the same unfinished history feature), `sixel.spec` (3 — xterm sixel addon environment, fails at baseline). Additionally, spawn-heavy specs (`process-port-panel`, `session.spec` switch, `dual-sidebar:173`) pass standalone but can exceed their windows in full combined runs under machine load — cross-file contention on a shared ttyd server, a suite property that predates this change; the per-spec standalone ledger is the meaningful gate.

## Migration Plan

Track A (foundations, no panel changes): React 19 bump → kit dependency + Tailwind wiring + visual smoke → token bridge + theme-class mechanism swap. Then ports in D5 order, each landing with `typecheck`, unit tests, build, and its targeted e2e specs green — and its SCSS sheet deleted. Finish with the e2e audit, the full suite, and a final manual light/dark + narrow-viewport pass. Every step is a revertible commit; the bridge and the ports are independent rollback boundaries. After the change lands, `add-resource-monitor-panel` builds on the kit (its re-scope is that change's business).

## Open Questions

- Exact Remixicon glyph per replaced lucide name (27 mappings) — chosen during the icon port with a Storybook/dev side-by-side check; wrong picks are one-line changes.
- Whether the welcome screen's decorative illustration needs any token-linked recolor or stays as-is — decided during its restyle step; either way no other step depends on it.
- Whether the sessions port splits into two change-units (list vs. detail) — an apply-time task-granularity split, visible in the tasks' checklists.
