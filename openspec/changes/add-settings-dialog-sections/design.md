# Design

## Context

See `proposal.md` for motivation and the capability deltas for the contracts. The relevant current state:

- The app's Settings dialog (`packages/app/src/components/settings/SettingsDialog.tsx`) is a kit `Dialog` with hand-rolled tabs and two immediate-apply sections. It has no save lifecycle and no server writes.
- Global chords live in `ShellLayoutController` as a capture-phase `window` listener matching `e.metaKey` and `e.key`; terminal find lives in the xterm custom key handler. The two do not share a binding source, and the shell chords do not fire on Linux.
- Files open through `openSurface(EDITOR_SURFACE_ID, path)` from the explorer and search; the notebook has explicit open actions. There is no routing seam, and the default home is per-surface.
- Sessions have no per-session program: `SessionManager::create` takes only name/columns/rows, and `ensure_pty` always spawns `config.command`. `pty::spawn` already accepts an argv vector.
- Agent engines are loaded once from `--engines-config` into `EngineRegistry`; `AgentManager` owns a clone. `POST /api/agent/runs` accepts a model but ignores it. There is no write path.
- Skills exist only as untracked `SKILL.md` directories under project and user roots; the app has no concept of them.
- The app follows the MVC convention in `.agents/skills/react-mvc-component`: models own state outside React, controllers compose behavior, views subscribe with `useSyncExternalStore`.

## Goals / Non-Goals

**Goals:**

- One settings surface whose sections each delegate to the layer that already owns the value, with a single immediate-apply pattern for client preferences and one draft-save pattern for the server registry.
- A single chord catalog shared by the shell and the terminal, matched by physical key code so both scopes agree.
- A single file-open seam so tree, search, and future entry points all honor the same routing decision.
- Engine editing that is a thin, validated projection over the existing `config.json` document, with live registry swap and no secret exposure.
- Skill discovery and run-time injection that never sends host paths or file bodies to the browser.

**Non-Goals:**

- Editing `config.json` keys other than `engines`, or exposing a generic config editor.
- Per-workspace or per-notebook hotkeys/editor rules/skills; all three are per-device.
- A real vim mode inside Monaco, or controlling an existing vim instance.
- Installing, updating, or authoring skills; the dialog is a viewer plus enable list.
- Making `keyRef` resolve to a different secret than the engine template already resolves.

## Decisions

### D1 — Settings sections as MVC slices over the existing dialog

Each new section is a small model + controller + view under `packages/app/src/components/settings/sections/`:

- `hotkeys/`: `HotkeyStore` (module singleton, `useSyncExternalStore`), `hotkeysPersistence.ts`, `HotkeysSection.tsx`.
- `files/`: `EditorRoutingStore` singleton, `editorRoutingPersistence.ts`, pure `resolveEditor(path, rules)`, `FilesSection.tsx`.
- `agents/`: `AgentEnginesDraftModel` (draft + validation + dirty flag), `AgentEnginesController` (GET on mount, PUT on save), `AgentsSection.tsx`.
- `skills/`: `SkillsStore` (discovery list + enabled ids), `skillsPersistence.ts`, `SkillsSection.tsx`.

The dialog owns only the tab list and the unsaved-changes guard. It reads `dirty` from the Agents controller through the existing notebook-dialog confirm pattern. Views do not read `localStorage` directly.

Alternative considered: one giant `settingsStore`. Rejected — it couples unrelated lifecycles and makes the Agents draft-save flow contaminate immediate sections.

### D2 — Immediate vs draft persistence

| Section | Owner | Apply | Storage |
|---|---|---|---|
| Appearance, Features | existing stores | immediate | existing keys |
| Hotkeys | app | immediate | `ttyd-hotkeys` v1 |
| Files | app | immediate | `ttyd-file-routing` v1 |
| Skills | app | immediate | `ttyd-skills-enabled` v1 |
| Agents | server | draft + Save | server engines document |

Each client store validates on read; a parse or shape failure yields defaults and is rewritten on the next write (spec: corrupt local settings). Stores notify subscribers synchronously so open surfaces and the shell handler see a change without a reload.

Alternative considered: draft-save for every section. Rejected — it adds a Save/Cancel for binary toggles that already apply live, inconsistent with the existing dialog.

### D3 — Chord model and matching

A chord is `{ code: string; meta: boolean; ctrl: boolean; alt: boolean; shift: boolean }`, stored per action id. Matching uses `KeyboardEvent.code` and exact modifier booleans, not `key`, so Shift+1 (`Digit1`) is stable across layouts and punctuation. Defaults are declared with a platform-neutral `mod` flag and resolved once at load to `meta` on macOS and `ctrl` elsewhere.

Action ids: `sidebar.toggle`, `zone.right.toggle`, `surface.activate.1` … `surface.activate.10`, `terminal.find`. Default codes: `KeyB`, `KeyJ`, `Digit1`…`Digit0`, `KeyF`.

The matcher is a module function (`matchHotkey(event): actionId | null`) backed by the same store the section renders. The shell's capture-phase listener calls it for its action ids; the xterm custom handler calls it for `terminal.find`. Capture + `stopPropagation` keeps a matched shell chord out of the PTY; the find match keeps it out of the shell catalog by construction (one effective chord per action).

Capture rules: ignore `keydown` for modifier-only keys, `Dead`, and `Unidentified`; let `Escape` cancel capture; require `meta || ctrl || alt`; reject a chord that collides with another action's effective chord. Change and reset apply immediately.

Trade-offs: the digit hold-to-reveal affordance in `ShellLayoutModel` still keys off the platform modifier, independent of which chord activates a surface. Rebinding surfaces away from digits leaves the reveal hint in place; this is accepted rather than reworking the reveal machinery.

Alternatives considered: store `event.key` (layout-dependent, breaks with Shift), or store a canonical string like `"Mod+Shift+K"` (needs parsing and cannot represent literal Ctrl on macOS). The object form is explicit and trivially comparable.

### D4 — File routing and the default open area

`resolveEditor(path, rules)` compares the basename against each rule's suffix: `name === suffix` or `name.endsWith("." + suffix)`, case-insensitively; the longest suffix wins; ties are impossible after duplicate validation. Unknown editor values are dropped at load. Rules are capped at 100 and suffixes at 64 characters.

A new `packages/app/src/dock/fileActions.ts` exports `openFile(path, options?: { home?: SurfaceZone | "center" })`:

1. Resolve the editor.
2. Resolve the home: explicit option, else the configured default area.
3. `monaco` → `openSurface(EDITOR_SURFACE_ID, path, { home })`.
4. `notebook` → `openSurface(NOTEBOOK_SURFACE_ID, path, { home })`.
5. `vim` → `createVimSession(path)` then `openSurface(TERMINAL_SURFACE_ID, sessionName, { home })`.

`FileExplorerPanel` and the search result activation call `openFile`; explicit "Open as notebook" actions keep forcing notebook. The default area is read at activation time, so a change affects the next open (spec scenario).

Alternative considered: extend `openSurface` itself with routing. Rejected — `openSurface` is a dock primitive and must stay surface-agnostic; the routing decision belongs above it.

### D5 — Vim sessions

Server:

- `POST /api/sessions` body gains optional `editor` (`"vim"`) and `path`. Supplying one without the other is a 400. The session is created with a spawn profile `{ argv, cwd }`; the profile is stored on `Session` and `ensure_pty` uses it instead of `config.command`.
- Validation reuses the file service's containment: add `FileService::resolve_openable_file(path)` that calls the existing `resolve(path, false)` (which rejects `..`, absolute paths, backslashes, and every symlink), checks `is_file`, and returns the absolute path. Errors map to the file API's typed codes; no file root is a distinct `file_editing_unavailable` error.
- `writable == false` → `vim -R <abs>`, else `vim <abs>`. The executable is `vim` (plus `vim.exe` lookup on Windows). Before creating the session, probe `PATH` with a small `find_executable` helper; not found → 422 `editor_unavailable`. This makes the failure visible at creation instead of a silently closed WebSocket.
- Client never supplies argv. This is the security boundary: only the fixed vim program with a validated workspace path.

Client (`sessionActions.ts`):

- `Map<path, sessionName>` for the current page life; `createVimSession` posts `{ name, editor: "vim", path }` with a generated name `vim-<basename-slug>-<4-hex>`. Duplicate names (collision) get one retry with a new suffix.
- Closing a vim tab removes the map entry. Reload clears the map; opening the file again creates a new session while the old one remains until closed. Accepted: the workspace restore path still reattaches surviving vim sessions because it restores by session id.

Alternative considered: deterministic session names per path. Rejected because an exited-but-present session would make "open file" focus a dead tab instead of starting vim, and the session registry does not remove sessions on process exit.

### D6 — Engine editing as a validated projection

Storage stays the existing `--engines-config` JSON document. The write route accepts `{ "engines": { ... } }`, reads the current document, replaces only `engines`, and ignores the rest of the request body. Non-engine keys survive.

Validation runs on the whole map before any write:

- name matches `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$`, non-empty;
- `cmd` non-empty; `args` are strings without NUL;
- `prompt_via` deserializes to the existing enum;
- `resume_flag` strings;
- `env` values strings; `${secret:NAME}` references are syntactically valid but do **not** require `NAME` to exist (a key can be configured before the server env is set);
- `models` unique, non-empty, each ≤ 128 chars;
- `base_url` is `http(s)://host...` or absent.

The request deserializes into a separate wire DTO with `deny_unknown_fields`, so a typo is a 400 rather than a silently ignored field; the DTO converts into the stored `EngineTemplate`, which keeps accepting unknown keys so a document written by a newer build still loads. On success: write a sibling temp file, `fsync`, rename over the original; then swap `AgentManager`'s registry behind `std::sync::RwLock<Arc<EngineRegistry>>`. Run start clones the `Arc`, so in-flight runs keep their template.

The **API-key environment variable** is a projection, not new spawn machinery: an engine's API key is the `env` entry whose value is exactly `${secret:NAME}` (normally keyed `NAME`). The public view reports `apiKeyEnv` as that entry's key and `apiKeySet` from the server environment. The editor's API-key row writes/removes `env[NAME] = "${secret:NAME}"`. If a legacy template has multiple secret-ref entries, the first is reported as the API key and the rest are listed as plain environment entries. This keeps `src/agent/spawn.rs` unchanged on the secret path and gives existing `config.json` files a working API-key row with no migration.

`{model}` and `{baseUrl}` substitution happens when building the spawn plan, over `args` and `env` values, single-pass. `model` resolution: requested model must be in `models` when non-empty; otherwise the first model; a `{model}` token with no resolvable model rejects the run. `{baseUrl}` with no base URL rejects. Templates without tokens are untouched, so existing engines behave identically.

The private registry route is mounted next to `/api/agent/*` and inherits the same auth middleware. If `--engines-config` is absent, `PUT` returns 409 with `editing_unavailable`; the UI disables the section.

Alternative considered: a separate database for engines. Rejected — the file is the deployment's source of truth, and a side store would fork it.

### D7 — Live registry

`AgentManager` changes `engines: EngineRegistry` to `engines: RwLock<Arc<EngineRegistry>>`. `list_engine_public()` and `start_run()` take a read lock only long enough to clone the `Arc`. The write path builds a new `Arc` from the validated map and swaps it under the write lock. No `await` is held across the lock.

### D8 — Skill discovery, ids, and bounds

New `src/agent/skills.rs`:

- Roots (in order): project `<file_root>/.agents/skills`, `.claude/skills`, `.pi/skills`; user `$HOME/.agents/skills`, `$HOME/.claude/skills`, `$HOME/.pi/agent/skills`.
- A skill is a direct child directory containing `SKILL.md`. Directories are read in name order; at most 500 entries per root and at most 64 KiB of each manifest are read.
- Frontmatter is parsed with a deliberately small parser: the leading `---` block, `key: value` lines, surrounding single/double quotes stripped. Block scalars are not interpreted (description falls back to empty). This avoids adding a YAML dependency for two fields.
- Id is `"{project|user}:{root-tag}:{dir}"`, e.g. `project:.pi:openspec-propose`, `user:.agents:impeccable`, `user:.claude:impeccable`. Stable, collision-free within a root, contains no absolute path.
- Display name: frontmatter `name`, else the directory name, capped at 120 chars. Description capped at 280 chars. Control characters become spaces; truncation appends `…`.
- Manifest path is kept only in the server-side `Skill` struct.

`GET /api/agent/skills` returns `{ skills: [{ id, name, description, source, rootLabel }] }`; discovery runs per request (cheap, and always current). No content endpoint. If `file_root` is absent, project roots contribute nothing but user roots still work.

`SkillsStore` refreshes discovery once when the app boots (best effort) and again when the section opens. The run getter returns the persisted enabled ids intersected with the last successful listing, so a stale or unknown id is never sent and never causes a rejected run.

Run resolution: `AgentManager` holds an `Arc<SkillService>`. For a request with skill ids, it re-discovers and rejects any id that does not resolve (including one whose manifest just disappeared), then builds the index:

```
## Available skills
Load a skill's SKILL.md when its description matches the task.
- <name> — <description> (manifest: <absolute path>)
...
```

at most 20 entries and 4096 bytes, one line per entry, names/descriptions/paths newline-collapsed, plus a final omission line when truncated. The index is prepended as `index + "\n\n" + prompt`; the composed prompt is otherwise untouched.

Alternative considered: return manifest bodies to the client and let it compose. Rejected — it leaks skill contents and host paths to the browser and bloats the notebook. Alternative: return paths to the client. Rejected for the same path-disclosure reason; the server is the only component that needs them.

### D9 — Client → run plumbing for models and skills

- `NotebookRunConfig` and `AgentSpawnRequest` gain `skills?: string[]`; the DSH adapter copies both `model` and `skills` verbatim.
- `NotebookController` gains an optional `getEnabledSkills?: () => string[]`; `runCell` calls it at run start and puts the ids on the config. A getter (not an array) means a settings change applies to the next run without remounting the notebook. `NotebookProvider` forwards the option for the kit's own composition, and the app's `components/notebook/bootstrap.ts` supplies it from `SkillsStore` when it builds the controller.
- The notebook's own model control stays free text in this change; the engine catalog's model list is authoritative at the server, which validates the requested model against it.

### D10 — Settings dialog state

Tabs are `appearance | features | hotkeys | files | agents | skills`. The active tab is local state, defaulting to Appearance on each open (no persistence). `role="tablist"`, `role="tab"`, `role="tabpanel"`, `aria-selected`, `aria-controls`, and Left/Right arrow handling follow the existing hand-rolled tab pattern; Arrow keys move focus and activate. The kit `Dialog` keeps Escape and focus trapping.

Dirty guard: switching away from `agents` with a dirty draft, or closing the dialog, opens the existing confirmation pattern (same as the notebook settings dialog) offering Discard/Keep editing. Other sections have nothing to guard.

## Risks / Trade-offs

- **Archive ordering**: `agent-run-channel` and `agent-notebook` deltas use MODIFIED against capabilities introduced by the still-open `add-agent-notebook-mvp`, so `openspec validate` reports that archiving this change first would fail. → The proposal states the required order; archive `add-agent-notebook-mvp` (and `add-notebook-run-history`) before this change. If that order is impossible, convert those deltas to ADDED requirements at archive time.
- **Vim is server-side software** → If `vim` is missing, creation returns a clear 422; the setting can still be selected but opening reports the error. No fallback to Monaco is attempted silently.
- **Vim session map is page-local** → Reloading and reopening a file starts a second vim session. Mitigation: workspace restore keeps the surviving tab; the extra session is closed by the user. Documented as a limitation.
- **`{model}`/`{baseUrl}` are reserved tokens in args/env** → An existing template containing those literal strings would change behavior. Mitigation: substitution is single-pass and only the exact tokens match; none of the shipped templates contain `{model}` or `{baseUrl}`. Tests assert templates without tokens are byte-identical.
- **Engine document writes race between tabs** → Last write wins; the dirty guard only protects the local tab. Mitigation: atomic replace prevents corruption, and the section refetches after a successful save. A revision or ETag check is deferred.
- **Secrets leak through a careless public projection** → The public template is an explicit allowlist (`name`, `cmd`, `args`, `promptVia`, `resumeFlag`, `envNames`, `envSet`, `models`, `baseUrl`, `apiKeyEnv`, `apiKeySet`); `env` values never serialize. Route tests assert the serialized body contains no secret value.
- **Skill descriptions are untrusted text entering a prompt** → They come from operator-installed files, are newline-collapsed, length-capped, and the index is bounded; a malicious skill is equivalent to a malicious engine prompt, not a browser XSS vector. The browser receives only sanitized display strings rendered as text.
- **Discovery cost grows with skill count** → Per-root entry cap (500) and per-manifest read cap (64 KiB); the dialog fetches once per open, runs discover at most once per creation.
- **`event.code` is layout-dependent for punctuation** → Letters and digits are stable; a punctuation binding recorded on one layout may produce a different character elsewhere. The capture UI shows `event.key` so the user sees what was recorded.
- **Browser/OS-reserved chords** (e.g. Cmd+W) cannot be intercepted → The dialog accepts them but they may close a tab or window first; a note in the section explains this. No attempt to block OS-level shortcuts.
- **Default open area `left` collides with sidebar-hosted panels** → Surfaces can home in the left zone alongside sidebar panels; the existing keep-alive host logic already supports it. No special case.

## Migration Plan

No data migration. Existing documents, `config.json` files, and localStorage entries remain valid:

1. Ship the read paths first (routing defaults to Monaco/right, chord catalog equals today's defaults, skills empty, engine listing gains fields).
2. Ship the server write route and skill endpoint; they are additive.
3. Ship the dialog sections and the vim session creation.
4. Rollback: revert the change; persisted keys are unknown to older builds and ignored, and the engines document remains a valid `config.json` (unknown fields are ignored by the old loader).

## Open Questions

None blocking. The following is deliberately deferred:

- Whether a future release should make the vim executable path configurable (`--vim`). Deferred: `vim` from `PATH` satisfies the feature and adding a flag would not change the specs.
