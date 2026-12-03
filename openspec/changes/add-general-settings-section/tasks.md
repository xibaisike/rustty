# Tasks

## 1. General preferences store

- [x] 1.1 Create `settings/general/store.ts` with `createPersistedStore` (key `ttyx-general`, v1): fields, ranges, and defaults per design.md decision 1; expose a `useTerminalPreferences()` hook and setters plus reset. Verify: unit tests cover defaults, each field's validation rejection, corrupt-JSON fallback to defaults, and reset clearing the entry.
- [x] 1.2 Export the owned-key set (cursorStyle, cursorBlink, fontFamily, fontWeight, fontSize, lineHeight, macOptionIsMeta) from the store module as the single source for precedence. Verify: unit test asserts the set matches the store's fields.

## 2. Terminal wiring

- [x] 2.1 Merge stored preferences into `termOptions` in the terminal wrapper (`components/terminal/index.tsx`) alongside the palette merge, and apply changed options in `Xterm.componentDidUpdate`, calling `fitTerminal()` when font family/weight/size or line height change. Verify: component test shows an open terminal's options update on store change and re-fit fires only for metric keys.
- [x] 2.2 Skip General-owned keys in `applyPreferences` (`components/terminal/xterm/index.ts`) while leaving the URL-query path untouched. Verify: unit tests — a `SET_PREFERENCES` frame carrying `fontSize` does not change the stored user value; a URL-query `fontSize` still applies.
- [x] 2.3 Replace the hardcoded presentation values in `App.tsx` termOptions with the store's defaults so fresh devices render identically. Verify: existing terminal/App tests pass unchanged; defaults test from 1.1 pins the values.

## 3. General section UI

- [x] 3.1 Build `sections/general/GeneralSection.tsx`: cursor style select, blink switch, font family text input (commit on blur/Enter, reject empty), weight select, size and line-height numeric inputs, reset control; no Save/Cancel. Verify: section tests — controls show documented defaults, edits persist immediately, reset restores defaults, empty font family is not committed.
- [x] 3.2 Render the Option-key (None / Sends Alt) control only on macOS using the hotkeys platform detection. Verify: tests with mocked platform show the control on macOS and hide it on Linux/Windows.
- [x] 3.3 Register General first in `SETTINGS_SECTIONS` and mount its panel in `SettingsDialog.tsx`, keeping Appearance the default active section; add styles consistent with existing sections. Verify: update `SettingsDialog.test.tsx` section-list expectations; dialog tests pass with General reachable and Appearance still active on open.

## 4. Integration verification

- [ ] 4.1 Exercise the full flow in the running app: change font size with two panes open (both re-fit), toggle cursor style/blink live, reconnect a session (user values survive `SET_PREFERENCES`), reload (values persist), reset (defaults return). Verify: observable behavior matches the spec delta scenarios; run the app package's full test suite green.