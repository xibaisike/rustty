# terminal-runtime Specification

## Purpose
Defines the contract for the terminal emulator engine embedded in the app: where its code comes from, how it renders and falls back, and which engine behaviors the app's custom terminal integrations rely on.

## Requirements

### Requirement: Terminal engine built from the pinned vendored source
The terminal emulator and its addons SHALL be built from the repository's `deps/xterm.js` submodule at the commit pinned in the gitlink, not from floating registry packages, and a developer or CI checkout that has not built those artifacts SHALL fail early with an actionable error naming the build step, before serving or bundling the app.

#### Scenario: Clean checkout without built engine artifacts
- **WHEN** the app is started in dev or production build mode and the submodule engine artifacts are absent
- **THEN** startup fails with an error that identifies the missing artifacts and states the command that builds them

#### Scenario: Engine update is a submodule bump
- **WHEN** the `deps/xterm.js` submodule is updated to a newer pinned commit and its artifacts are rebuilt
- **THEN** the app compiles and runs against the new engine without any dependency manifest pointing at registry versions

### Requirement: Renderer selection and fallback
The terminal SHALL render with the WebGL renderer whenever it can initialize, and SHALL fall back to the DOM renderer when WebGL cannot be created or the WebGL context is lost, with no third (canvas) renderer path offered anywhere in the app.

#### Scenario: WebGL unavailable at startup
- **WHEN** WebGL context creation fails when a terminal first opens
- **THEN** the terminal renders and remains fully interactive through the DOM renderer

#### Scenario: WebGL context lost at runtime
- **WHEN** an active terminal loses its WebGL context
- **THEN** the terminal continues rendering via the DOM renderer with content and scroll position intact

#### Scenario: Default configuration uses WebGL
- **WHEN** an app session starts with default preferences
- **THEN** the terminal loads the WebGL renderer

### Requirement: Scroll integrity for lazily loaded history
Paging unloaded history rows into the terminal buffer SHALL not displace the user's current viewport: a user scrolled into history stays at the same content, the scrollbar reflects the enlarged range, and scrolling to the bottom — including automatic follow of live output — returns the viewport to the bottom.

#### Scenario: History spliced in while scrolled up
- **WHEN** unloaded history rows are inserted at the top of the buffer while the user is scrolled into history
- **THEN** the visible rows stay the same and the scrollbar thumb resizes to reflect the added rows

#### Scenario: Live output while scrolled up
- **WHEN** new server output arrives while the user is scrolled into lazily loaded history
- **THEN** the viewport does not jump and a scrollback-consistent jump-to-bottom control or gesture returns to live output

### Requirement: Wrapped-line state of restored frames applies visibly
Screen frames and history rows that carry wrapped-line state SHALL render wrapped continuations as continuations of the previous row — no forced break and no joined lines — through the engine's buffer-level wrapped-state path, keeping the engine's line objects read-only where the engine now requires that.

#### Scenario: Server frame marks a row as wrapped
- **WHEN** an applied frame sets wrapped state on buffer rows
- **THEN** those rows render as a single logical line with selection and resize reflow treating them as wrapped

#### Scenario: Wrapped state survives lazy paging
- **WHEN** lazily loaded history rows with wrapped continuations are spliced into the buffer
- **THEN** the reflowed view matches the server-reported wrapping

### Requirement: Custom escape-sequence handlers keep priority
The engine SHALL keep a public registration path for custom OSC and CSI handlers so terminal-surface features that ride on private sequences (notifications, prompt/command history, status) continue to fire before built-in handling, without reaching into undocumented engine internals for sequence interception.

#### Scenario: Registered OSC handler processes its sequence
- **WHEN** the PTY output contains an OSC sequence registered by a terminal-surface feature
- **THEN** the registered handler receives the sequence payload and the sequence is not rendered as buffer content
