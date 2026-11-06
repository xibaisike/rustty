# Proposal

## Why

The app's Settings dialog currently exposes only appearance and rail behavior. Everything else that users need to configure is either hard-coded or reachable only by hand-editing server files: global chords are compiled into the shell, every file opens in Monaco in the right zone, agent engines (and their API-key environment references, models, and base URL) live in `config.json` and require a server restart to change, and skills discovered on the machine have no UI at all. The result is a configuration surface that does not match what the product can do.

This change turns the Settings dialog into the app's configuration surface: four new sections (Hotkeys, Files, Agents, Skills) that expose behavior already present in the shell, the file system, the agent-run channel, and the agent skill directories, with each section owned by the layer that enforces it.

## What Changes

- **Settings dialog shell**: add Hotkeys, Files, Agents, and Skills sections beside Appearance and Features. Client preference sections apply immediately and persist per device; the server-backed Agents section is draft-then-save with inline validation. The dialog keeps the kit's focus and keyboard behavior.
- **Hotkeys**: a catalog of the app's global actions, each with a platform-aware default chord; the user can record a custom chord, reset one row or all rows, and conflicting bindings are rejected. Overrides persist locally and take effect immediately, including inside a focused terminal.
- **Files**: extension-to-editor rules choosing between Monaco, vim, and the agent notebook, plus a default open area (center, right, left, bottom). Activation from the explorer or search resolves the rule; vim opens a new terminal session running vim on that file (read-only `vim -R` when the server is not writable) in the chosen area.
- **Agents**: an authenticated server API to read and update the named agent engine registry, plus live reload without restart. Each engine exposes its command/args, API-key environment variable **name** and whether the server has it set, its model list, and its base URL; secret values are never readable or writable through the API.
- **Skills**: the server discovers `SKILL.md` directories under project and user skill roots and exposes their names and descriptions (never host paths); the Skills section lists them with per-device enable toggles. Enabled skills travel with agent runs as ids, and the server prepends a bounded skill index to the run prompt so the engine can load them by path.
- **Non-goals**: editing secret values from the browser; arbitrary client-supplied commands or argv; vim keybindings inside Monaco; installing or editing skill files from the dialog; third-party plugin skills.

No existing user-visible behavior is removed. Files with no matching rule keep opening in Monaco in the right area, and the current chords remain the defaults.

## Capabilities

### New Capabilities

- `app-settings`: the Settings dialog as the app's configuration surface — its section list, which layer owns each section's values, immediate-apply versus draft-save semantics, per-device persistence, and accessibility.
- `app-hotkeys`: the catalog of rebindable global actions, default chords, key capture and normalization, conflict rejection, reset, persistence, and immediate effect across the shell and terminal.
- `agent-skills`: server-side discovery of `SKILL.md` skills, the sanitized listing, the per-device enabled set, and the bounded skill index injected into agent runs.

### Modified Capabilities

- `file-explorer`: file activation resolves a configured extension-to-editor rule and a default open area; vim targets create a terminal session instead of an editor tab.
- `terminal-workspace`: terminal sessions support a per-session spawn profile, used by vim file sessions while keeping tabs, keep-alive, and restore behavior unchanged.
- `agent-run-channel`: the engine template registry becomes readable and writable at runtime behind authentication, exposing models/baseUrl and environment-variable presence, reloading live, and accepting a model plus skill ids on run creation.
- `agent-notebook`: the notebook's composed prompt is acknowledged as the prompt body, with the server's skill index prepended when skills are enabled. (Both this capability and `agent-run-channel` are still in flight in `add-agent-notebook-mvp`; this change's deltas stack on them and MUST archive after that change.)

## Impact

- **`packages/app`**: `src/components/settings/SettingsDialog.tsx` (+ new section components and styles); `src/dock` shell key handling and `ControlCluster` settings entry; `src/components/terminal/xterm` find chord; file activation in `FileExplorerPanel`, `FileSearchPanel`, and `sessionActions`; new models/controllers for hotkeys, file-open preferences, skills, and agent engine config.
- **`packages/xterm-kit`**: `AgentSpawnRequest` gains skill ids; the DSH adapter passes them through. No change to run streaming or persistence.
- **`src` (Rust)**: `config.rs` engine template fields (`models`, `baseUrl`) and registry mutation; new authenticated engine-config and skill-discovery routes; `agent/spawn.rs` live registry; `session.rs`/`ws.rs`/`api.rs` per-session argv; `lib.rs` route wiring.
- **Persistence**: new per-device localStorage keys for hotkeys, file-open preferences, and enabled skills; the engines document remains the server source of truth (written atomically, other keys preserved).
- **Dependencies**: none new. Vim is resolved from the server's `PATH`; when it is absent, creating a vim session fails with a clear error instead of opening a dead tab.
- **Docs/tests**: OpenSpec specs above; unit tests for key matching, rule resolution, engine-config validation/persistence, skill parsing and prompt bounds, session argv; e2e coverage for each settings section.
