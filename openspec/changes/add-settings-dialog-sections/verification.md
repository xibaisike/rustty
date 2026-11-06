# Verification — add-settings-dialog-sections

Recorded at the end of implementation. Commands were run from the repository
root unless a `cd` is shown.

## Automated suites

| Command | Result |
| --- | --- |
| `cargo test --lib` | 292 passed, 0 failed |
| `cargo clippy --all-targets` | only the pre-existing warnings (`osc133` dead code, `session::process_osc133`, `term_state`, `ws`/`agent::ws` unused items, `processes`) |
| `npm --prefix packages/xterm-kit test` | 44 files / 425 tests passed |
| `npm --prefix packages/xterm-kit run typecheck` | clean |
| `npm --prefix packages/app test` | 825 passed, 8 pre-existing failures (see below) |
| `npm --prefix packages/app run typecheck` | clean outside the pre-existing `e2e/*` and `RailSurfacesDialog` type noise |
| `npx biome check <touched files>` | clean |
| `npx playwright test e2e/settings-sections.spec.ts` | 6 passed |

The 8 app failures are the repository baseline, verified by running the same
five files in a clean `git worktree` at `HEAD`: `ContextPanel > Escape closes
only the focused zone` (its `closeZoneOnEscape` call is commented out at `HEAD`),
`sharedGitQueryStore > GitPanel and a second subscriber share one store`,
`PortsSection` ×1, `SnapshotsSection` ×4, and `NotebookSurface > opens a seeded
document`. None of them touch this change, and each fails identically without
it. Separately, `e2e/notebook-live-run.spec.ts` has a stale `.xk-status-badge`
locator that now matches both the cell badge and the run-tab pill.

## 8.1 End-to-end flow

`packages/app/e2e/settings-sections.spec.ts` runs against the real server
(`--file-root`, `--engines-config`, real vim in `PATH`):

1. **Rebind and use** — Settings → Hotkeys → *Find in terminal* → Change, press
   `Ctrl+Shift+F`; the row shows the new chord, `ttyd-hotkeys` holds the
   override, the chord opens the find bar on a live terminal, and the old
   `Ctrl+F` no longer opens it.
2. **Suffix → vim** — Settings → Files, add `settings-vim.txt` → Vim; opening
   the file from the tree spawns a `vim-…` session whose terminal draws the
   buffer, a second open reuses that session instead of spawning another, and
   the tab plus buffer survive a page reload (the PTY reattaches).
3. **Engine edit then run** — Settings → Agents loads the legacy fixture
   document ("no key configured"), edits models/base URL/API-key variable, and
   saves through `PUT /api/agent/engines` (200). After a reload the listing
   shows the new models and an `unset` key badge.
4. **Enable a skill** — Settings → Skills lists a discovered project skill,
   enabling it writes `ttyd-skills-enabled`, and *Disable all* clears it.

The *run prompt* half of the task is covered server-side instead of through the
replay engine (which never echoes a prompt): `src/agent/routes.rs`
`runs_prepend_the_skill_index_and_keep_the_composed_prompt` and
`runs_reject_unknown_skill_ids` assert the index prefix and the wholesale
rejection.

## 8.3 Accessibility

`Settings sections › Settings keyboard access` drives the whole section with the
keyboard only:

- Enter on the Settings control opens the dialog on Appearance; ArrowRight
  moves to Features and Home/End jump to the ends, with `aria-selected` and the
  roving `tabindex` following.
- The Skills enable checkbox toggles with Space (`aria-checked`/`checked` flip).
- The chord recorder starts with Enter and Escape cancels without changing the
  binding.
- An Agents edit + Escape raises the guard dialog (*Discard* / *Keep editing*
  buttons visible); Escape keeps editing with the draft intact, and a keyboard
  tab switch re-raises it, where Enter on *Discard* drops the edit and lands on
  the requested section.

Layout checked at a narrow (screen-reader-sized) viewport: sections stack, the
hotkey table scrolls inside the panel, and no control is clipped.

## 8.4 Rollback

- `Rollback › removing the new device keys restores every section default`
  sets a hotkey override, a file rule and a default area, deletes
  `ttyd-hotkeys`, `ttyd-file-routing` and `ttyd-skills-enabled`, reloads, and
  observes `Ctrl+F`, the `right` default area and "No rules yet".
- `agent::routes::tests::a_legacy_engines_document_can_be_read_and_edited`
  starts from a document with only `cmd`/`args`/`prompt_via`: the listing
  projects empty `models`/`baseUrl` and a `false` `apiKeySet`, an edit through
  `PUT` succeeds, and the written document still parses as a registry.
- `config::tests::legacy_engine_documents_still_load` covers the stored
  template's unknown-field tolerance.
