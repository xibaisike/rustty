# Design

## Context

See proposal.md — Why. Current state: terminal options are hardcoded in `packages/app/src/App.tsx:29-41` and flow through `SessionLayout`/`ThemedTerminal` into `Xterm.open()` (`components/terminal/xterm/index.ts`). Two runtime writers already exist: the theme palette (applied in the wrapper's `componentDidUpdate`, `components/terminal/index.tsx:135-138`) and server `SET_PREFERENCES` frames (`applyPreferences`, `xterm/index.ts:1235-1361`, whose default case writes any unknown key straight into `terminal.options` and re-fits on `font*`). URL-query overrides (`parseOptsFromUrlQuery`, `xterm/index.ts:968`) are a third, explicit path. Per-device settings use `createPersistedStore` (`settings/persistence.ts`) with `useSyncExternalStore` hooks; Server/Hotkeys/Files sections apply immediately with no dirty-draft registration.

## Goals / Non-Goals

**Goals:**
- One persisted General store that owns its terminal option keys end to end: defaults, live apply, reconnect safety, reset.
- Reuse the palette's live-update path so every open pane and every future pane picks changes up without new plumbing.

**Non-Goals:**
- Cursor blink speed (xterm hardcodes it per renderer; decision C — no `deps/xterm.js` changes).
- Bundled fonts, font-availability detection, Monaco editor font settings.
- Server-side or cross-device sync of these preferences.

## Decisions

1. **Store shape and defaults.** `settings/general/store.ts` via `createPersistedStore` (key `ttyx-general`, version 1). Fields: `cursorStyle` (`block|bar|underline`), `cursorBlink` (boolean), `fontFamily` (string), `fontWeight` (`normal|bold|100..900`), `fontSize` (number, 6–72), `lineHeight` (number, 1.0–3.0), `macOptionIsMeta` (boolean). Defaults equal today's shipped behavior: block, no blink, the App.tsx font stack, normal weight, 13, 1.2, Option-as-Meta on macOS. Parse validates each field; invalid entries fall back to defaults per the existing corrupt-settings requirement. Alternative: extend `appearancePersistence` — rejected; appearance is theme identity, these are device preferences, and the settings store pattern already fits.

2. **Live apply rides the palette path.** A `useTerminalPreferences()` hook merges the store into `termOptions` in the terminal wrapper exactly where the palette merges today; `Xterm.componentDidUpdate` diffs and assigns changed options, calling `fitTerminal()` when `fontFamily`/`fontWeight`/`fontSize`/`lineHeight` change (cell metrics). Alternative: subscribe inside the `Xterm` class — rejected; duplicates the existing React-driven update path and risks double-apply ordering.

3. **Precedence: General owns its keys.** `applyPreferences` skips the owned-key set above, so `SET_PREFERENCES` on (re)connect cannot overwrite user choices. URL-query overrides still apply — they are explicit per-load intent, unlike the automatic server frame. Alternative: re-apply user prefs after each frame — rejected; causes visible flicker and ordering complexity for no gain. Implementation refinement: URL-query overrides are not a separate apply path — the `SET_PREFERENCES` handler merges `clientOptions`, the server frame, and `parseOptsFromUrlQuery` into one object before calling `applyPreferences`. The skip therefore takes a second `urlOverrides` parameter and exempts owned keys present in it (`isGeneralOwnedKey(key) && !(key in urlOverrides)`), preserving the URL exception through the merged path.

4. **Option-key row is macOS-only.** Reuse the hotkeys module's platform detection; render the None/Sends Alt control only on macOS. `macOptionClickForcesSelection` stays as shipped. On other platforms the stored value is ignored (Alt is always Meta).

5. **Font family is a free-text stack input.** Default placeholder shows the shipped stack; empty/whitespace input is not committed. No preset dropdown or `document.fonts.check` probing in this change — a bad family name degrades to the browser's monospace fallback, which is recoverable via reset.

6. **Nav placement.** General is first in `SETTINGS_SECTIONS`; the dialog's default active section stays Appearance so existing open behavior (and tests) are unchanged. Reset-to-defaults clears the store entry, matching Hotkeys' reset-all semantics.

## Risks / Trade-offs

- [Font-metric changes resize every pane at once] → reuse the existing `fitTerminal()` path already exercised by server `font*` preferences; debounce numeric inputs' commit (commit on blur/Enter, not per keystroke).
- [Skipping server keys silently ignores ttyd CLI `-O fontSize=...` style options] → documented ownership in the section copy/spec; URL query remains the explicit escape hatch.
- [Unusable font family makes the terminal unreadable] → reset control is always visible; validation rejects empty input.
- [Two dialog variants in flight (grouped nav vs flat tabs)] → the change touches only the section registry and panel mount, which both variants share.

## Open Questions

(none — blink speed deferred by decision C; font presets deferred as a non-goal.)