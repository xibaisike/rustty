# Tasks

## 1. Settings shell and shared persistence

- [x] 1.1 Add a validated per-device persistence helper (read → validate → defaults, write → notify) and verify corrupt/unknown values fall back with unit tests
- [x] 1.2 Add the `appearance | features | hotkeys | files | agents | skills` tab registry with `tablist`/`tab`/`tabpanel` roles, `aria-selected`/`aria-controls`, and Left/Right arrow activation in `SettingsDialog.tsx`; verify with a component test covering keyboard navigation and Escape focus return
- [x] 1.3 Add section layout styles sourced only from kit tokens and verify `npm run check` plus a visual check that no hardcoded colors appear in the new stylesheet
- [x] 1.4 Add an unsaved-changes guard seam to the dialog using the existing confirmation pattern; verify switching away from a dirty draft asks before discarding and the dialog stays open on "keep editing"
- [x] 1.5 Document the settings sections and their persistence keys in `packages/app/README.md`; verify the documented keys match the constants in code

## 2. Hotkeys

- [x] 2.1 Implement the chord model (`code` + four modifiers), platform default resolution (`Mod` → Meta/Ctrl), action catalog, and effective-binding/list helpers; verify unit tests for defaults on macOS and Linux and for code-based normalization (Shift+Digit1)
- [x] 2.2 Implement the hotkey store, `ttyd-hotkeys` persistence, conflict detection, per-action reset, and reset-all; verify unit tests reject duplicates with the owning action and allow an action's own chord
- [x] 2.3 Implement capture validation (modifier-only, `Dead`, `Unidentified`, missing Meta/Ctrl/Alt, Escape cancels); verify unit tests for each rejection path and for the accepted shape
- [x] 2.4 Replace the shell's `e.metaKey`/`e.key` matching in `ShellLayoutController` with `matchHotkey`, keeping the capture phase, `preventDefault`, and `stopPropagation`; verify existing shell-layout tests pass and a new test fires a rebound chord on Linux-style Ctrl
- [x] 2.5 Route the terminal find key in `packages/app/src/components/terminal/xterm/index.ts` through `matchHotkey("terminal.find", event)`; verify an xterm test opens find on the effective chord and that a rebound shell chord still does not reach the PTY
- [x] 2.6 Build `HotkeysSection` with grouped rows, default and current columns, Change/Reset, inline errors, and platform key labels; verify component tests for capture, conflict display, and reset

## 3. File routing and default open area

- [x] 3.1 Implement `resolveEditor(path, rules)` with basename/`.suffix` matching, longest-suffix precedence, case-insensitivity, and Monaco fallback; verify unit tests for extension, multi-dot suffix, basename, ambiguous rules, and unmatched files
- [x] 3.2 Implement rule validation and the `ttyd-file-routing` store (suffix length/cap, separators, whitespace, wildcards, case-insensitive duplicates, default area enum, unknown-editor drop); verify unit tests for every rejection and for corrupt stored data
- [x] 3.3 Add `openFile(path, { home? })` in `packages/app/src/dock/fileActions.ts` resolving editor, home, and `openSurface`; verify unit tests for each editor and for explicit-home precedence over the configured area
- [x] 3.4 Route tree activation and search-result activation through `openFile` while keeping explicit "Open as notebook" actions forceful; verify existing explorer/search tests pass and new tests assert routing for Monaco, notebook, and vim
- [x] 3.5 Build `FilesSection` with the rule table, add/remove, editor select, default-area select, and reset; verify component tests for add, duplicate rejection, removal, and area change applying to the next open

## 4. Vim sessions

- [x] 4.1 Add `FileService::resolve_openable_file` reusing `resolve(path, false)` plus `is_file`; verify tests accept a workspace file and reject traversal, absolute paths, symlinks, directories, and missing paths
- [x] 4.2 Add `spawn_argv: Option<Vec<String>>` to `Session`, a `create_with_argv` path, and make `ensure_pty` prefer it; verify a PTY test runs a custom argv and the default `config.command` path still works
- [x] 4.3 Extend `POST /api/sessions` with `editor`/`path`, validate the pair, probe `PATH` for vim, build `vim [-R] <abs>`, and return typed errors (`editor_unavailable`, `file_editing_unavailable`, file-API codes) without creating a session; verify route tests for writable, read-only, missing editor, disabled file API, and each bad path
- [x] 4.4 Add `createVimSession(path)` to `sessionActions.ts` with the per-page path→session map, unique naming, 409 retry, and cleanup on tab close; verify unit tests for reuse and retry
- [x] 4.5 Verify the integration end to end: a vim-routed file opens a terminal in the configured area, survives tab switches and moves, and reattaches after reload when the session survives

## 5. Engine registry fields and editing (server)

- [x] 5.1 Extend `EngineTemplate` with `models` and `base_url`, keep legacy documents loading unchanged, and add the explicit public projection (`apiKeyEnv`, `apiKeySet`, env names, model list, base URL); verify serde tests and an API test asserting no secret value appears in the response
- [x] 5.2 Implement whole-registry validation (name shape, non-empty cmd, string args/env, prompt channel, secret-ref syntax, unique models, http(s) base URL, `deny_unknown_fields`); verify table-driven tests for every rejection
- [x] 5.3 Implement document replacement preserving non-engine keys with same-directory temp file + fsync + rename; verify a test writes a fixture with extra keys, asserts they survive, and asserts an invalid request leaves bytes untouched
- [x] 5.4 Swap `AgentManager` to a live registry behind an `RwLock<Arc<EngineRegistry>>`; verify a test replaces the registry mid-run and observes the in-flight run keep its template while a new run uses the new one
- [x] 5.5 Add authenticated `GET`/`PUT /api/agent/engines` under `base_path`, with 409 `editing_unavailable` when no config path is set; verify auth-rejection, success, and no-config tests
- [x] 5.6 Implement single-pass `{model}`/`{baseUrl}` substitution and model resolution (requested-in-list, first-listed default, missing-token rejection); verify tests for each case and for a template without tokens remaining byte-identical

## 6. Agents settings UI

- [x] 6.1 Implement the draft model and controller (load on open, whole-map validation mirror, dirty flag, server field-error mapping); verify unit tests for dirty transitions and rejected saves keeping the draft
- [x] 6.2 Build `AgentsSection` engine cards (name, command, args, prompt channel, resume flag, models, base URL, remove/add) with Save/Cancel and inline errors; verify component tests for load, edit, save, failure, and discard
- [x] 6.3 Add the API-key environment row (name input, set/unset indicator, never a value) and the advanced environment rows; verify a component test asserts no secret value is rendered or submitted and that set/unset renders correctly
- [x] 6.4 Wire the dirty guard into tab switches and dialog close; verify a component test for discard, keep-editing, and confirmed close
- [x] 6.5 Document the engine fields, the API-key projection, and the `{model}`/`{baseUrl}` tokens in `packages/app/README.md`; verify the documented example saves through the running API

## 7. Skills

- [x] 7.1 Implement `src/agent/skills.rs` discovery (six roots, per-root entry cap, manifest read cap, sorted order), frontmatter parsing, fallback naming, sanitization, and stable ids; verify unit tests for project/user roots, missing manifest, malformed frontmatter, non-UTF-8, long text, and duplicate ids
- [x] 7.2 Add authenticated `GET /api/agent/skills` under `base_path` and mount it in `AgentManager`/`AppState` with the workspace root; verify tests for auth, project+user listing, no-file-root behavior, and that no host path or manifest body is in the JSON
- [x] 7.3 Implement `SkillsStore` + `ttyd-skills-enabled` persistence (boot refresh, toggle, idempotent enable, stale-id pruning, reset) and build `SkillsSection`; verify unit tests for the store and component tests for listing, toggle, reset, and fetch failure with retry
- [x] 7.4 Add `skills?: string[]` to `AgentSpawnRequest` and `NotebookRunConfig`, copy it in the DSH adapter, and thread a `getEnabledSkills` getter through `NotebookController`, `NotebookProvider`, and `components/notebook/bootstrap.ts`; verify adapter and controller tests for ids on the run request, including a settings change between runs
- [x] 7.5 Implement run-time id resolution, unknown/vanished-id rejection, and the bounded index builder (20 entries, 4096 bytes, newline collapsing, omission line); verify unit tests for each bound and an integration test asserting the prompt starts with the index and is otherwise unchanged
- [x] 7.6 Verify a run with no skill ids has a byte-identical prompt to the composed prompt and document the skill roots and injection format in `src/agent/skills.rs` module docs and `packages/app/README.md`

## 8. Integration checks

- [x] 8.1 Add an end-to-end flow: rebind a chord and use it, set a suffix to vim, open that file, edit and save an engine then run, enable a skill and inspect the run prompt; verify with Playwright and the Rust integration tests
- [x] 8.2 Run `cargo test`, `cargo clippy --all-targets`, `npm run check`, `npm --prefix packages/app run typecheck`, `npm --prefix packages/app test`, and `npm --prefix packages/xterm-kit test`; fix all regressions
- [x] 8.3 Verify accessibility of the tab list, capture control, toggles, and dirty-guard dialog with keyboard-only navigation and a screen-reader-sized viewport; record the result in the change
- [x] 8.4 Verify rollback: remove the new localStorage keys and confirm defaults; start the server with an untouched legacy `config.json` and confirm read/edit of an engine still works

## Workflow follow-up

- Archive `add-agent-notebook-mvp` (and `add-notebook-run-history` if still open) before this change; its `agent-run-channel` and `agent-notebook` deltas are MODIFIED against those in-flight capabilities.
- After archive, verify the merged specs contain the engine-editing and skill-prelude requirements and that `openspec validate --specs` passes.
