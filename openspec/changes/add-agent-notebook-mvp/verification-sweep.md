# Verification Sweep Record (task 11.1)

Change: `add-agent-notebook-mvp` · Board task-8 · Executed by lead · 2026-10-24 ~01:40 (Asia/Shanghai)
Verdict: **PASS** — every gate green, or exactly at the recorded pre-existing debt baseline (documented below).

## Gates run by the lead (own runs, not delegated reports)

| Gate | Command | Result |
| --- | --- | --- |
| Server | `cargo test` (repo root) | **239 passed; 0 failed** (after the config-pin relaxation fix, re-run by lead) |
| xterm-kit types | `npm run typecheck` (packages/xterm-kit) | exit 0, **0 errors** |
| xterm-kit tests | `npm run test` (packages/xterm-kit) | **25 files / 227 tests passed** |
| app tests | `npm run test` (packages/app) | 16 failed / **690 passed** — failing set EXACTLY the pre-existing baseline (see debt record) |
| app types | `npm run typecheck` (packages/app) | **5 errors** — exactly the pre-existing baseline (RailSurfacesDialog ×2, e2e/find-bar.spec ×3); zero from this change |
| notebook e2e | `npx playwright test e2e/notebook-dock.spec.ts e2e/notebook-live-run.spec.ts` | **5/5 passed** (lead-run, independent of author) |
| existing e2e spots | `npx playwright test e2e/terminal-workspace.spec.ts e2e/surface-zones.spec.ts` | 20 passed; 3 failed = pre-existing surface-zones cluster (A/B stash-proven by rust-agent: identical failures at HEAD without this change's code) |
| OpenSpec | `openspec validate add-agent-notebook-mvp` | **valid** |

## Spec-delta spot checks (task 11.1 clause)

- **Mid-run reload** (agent-notebook "Mid-run reload recovery"; design D9 headline): proven live twice —
  `acceptance-mvp1.md` (localStorage-binding era: sinceBytes 217 == persisted length, sidecar == server log
  sha256 `af1f63ed…` both, 217+2966 == 3183) and re-proven on the final architecture in
  `acceptance-persistence.md` (document-binding era: run `run-1a1699517e7-3`, sinceBytes 217, byte-identical
  1820 B sha `0e5b3cca…` both files, binding auto-cleared post-finalization). Lead independently verified
  both hash pairs on disk (`/home/xibai/nb-harness-{ws/runs,logs}/`).
- **Secrets never exposed** (agent-run-channel "Secrets stay server-side"; agent-notebook "The document never
  contains secrets"): engine listing carries envNames only (cargo tests `engine_listing_and_errors_never_expose_secrets`
  + live smoke in acceptance-mvp1.md); the real credential value and its 12-char prefix grep **zero hits**
  across config.json, dsh-llm-patch.yml, notebook.md, all sidecars, all fixtures, and all change-directory
  records; the only `sk-` strings in records are synthetic planted-test markers (`sk-4/5/11`); docCodec
  secret-planting unit tests + the live check in acceptance-persistence.md (credential loaded in memory,
  absence asserted, never printed).

## Pre-existing repo debt (NOT from this change — do not attribute to it)

Recorded baseline at HEAD before any task-12/7 edits (rust-agent's baseline run, lead-confirmed):

- packages/app vitest: **16 failed / 679→690 passed** — RailSurfacesDialog ×6, ContextPanelRail ×2,
  DockShell ×1, ContextPanel ×1, sharedGitQueryStore ×1, PortsSection ×1, SnapshotsSection ×4.
  Root: an unfinished "hideable rail surfaces / configure dialog" feature — tests reference a `savedHidden`
  API that exists ONLY in `src/dock/__tests__/RailSurfacesDialog.test.tsx`; the implementation half never
  landed (committed tests-first debt; `port-left-sidebar`'s open 6.2 is unrelated).
- packages/app typecheck: **5 errors** — RailSurfacesDialog ×2 (same feature) + e2e/find-bar.spec.ts ×3
  (untyped `page` params, untouched since commit b163435).
- packages/app playwright e2e/surface-zones.spec.ts: **3 failures** — "expand overlays…", "a cancelled drag
  changes nothing", "Escape closes only the focused zone" (same zone/rail debt cluster; A/B stash-proven
  pre-existing).

Recommended follow-up: a separate change to finish or retract the rail-hidden-surfaces feature.

## Sweep-internal finding + fix (the only regression this change produced)

`config::tests::repository_config_json_provides_the_dsh_headless_engine` (added in 6.1) pinned the exact
repo-config args `["headless","--json"]`; task-4's approved engine-route change (machine-specific `--patch`
overlay in per-deployment config.json) tripped it. Fixed by relaxing the test to structural assertions
(cmd/contains `--json`/ref-form env/prompt_via/resume_flag) with a rationale doc-comment so the pin cannot
be re-armed (src/config.rs only). Post-fix `cargo test`: 239/239, lead-verified.

## Final state

- tasks.md: 30/30 complete; `openspec instructions apply` → all_done (verified after marking 11.1).
- Evidence retained: `/home/xibai/nb-harness-logs/` (13 run logs), `/home/xibai/nb-harness-ws/` (live
  notebook doc + runs/ sidecars), `acceptance-mvp1.md`, `acceptance-persistence.md`, this file.
- All test servers killed; ports released; no git commits made (working tree left for user review).
