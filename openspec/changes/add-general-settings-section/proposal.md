# Proposal

## Why

Terminal presentation is hardcoded in the app (`App.tsx` termOptions): users cannot change cursor style, blink, font family/weight/size, line height, or macOS Option-key behavior without editing source. The Settings dialog is the established configuration surface, but it has no section for these personal terminal preferences.

## What Changes

- Add a **General** section to the Settings dialog, listed first, exposing: cursor style (block/bar/underline), cursor blink (on/off), font family, font weight, font size, line height, and Option key (None / Sends Alt, macOS only).
- Changes apply immediately to every open terminal and to terminals opened later, persist per device (localStorage), and offer a reset to the documented defaults. No Save step.
- The General store owns its option keys: server-delivered `SET_PREFERENCES` frames skip them so reconnects cannot overwrite user choices; explicit URL-query overrides still apply.
- Cursor blink is a boolean only. Blink **speed** is explicitly out of scope: xterm.js hardcodes the rate per renderer (WebGL 600ms, DOM 1s CSS) and exposing it would require patching the vendored engine.
- Correct the sections-list requirement to match the shipped dialog (it currently omits Server and LSP) while adding General.

## Capabilities

### New Capabilities

(none)

### Modified Capabilities

- `app-settings`: the "Settings dialog sections" requirement gains General (and is corrected to list Server and LSP); new requirements cover General's immediate-apply/persistence/reset behavior, its ownership of terminal option keys against server preferences, the macOS-only Option-key control, and defaults that preserve today's shipped terminal presentation.

## Impact

- `packages/app/src/components/settings/SettingsDialog.tsx` — section registry, tab entry, panel mount.
- New `packages/app/src/settings/` store (via `createPersistedStore`) plus a `sections/general/GeneralSection.tsx` following the Server/Hotkeys immediate-apply pattern.
- `packages/app/src/components/terminal/index.tsx` and `terminal/xterm/index.ts` — merge stored preferences into termOptions, apply live updates (re-fit on font-metric changes), and skip General-owned keys in `applyPreferences`.
- `packages/app/src/App.tsx` — hardcoded termOptions become the documented defaults.
- No changes to `deps/xterm.js`, the server, or any dependency manifest.