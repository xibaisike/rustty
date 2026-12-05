# Spec Delta

## Purpose

Defines the app's global keyboard actions as a discoverable, rebindable catalog: which actions exist, their platform-aware defaults, how a custom chord is captured and validated, and where the effective binding is honored.

## ADDED Requirements

### Requirement: Rebindable action catalog

The app SHALL define a catalog of global actions: toggle sidebar, toggle right zone, activate surface 1 through surface 10 (the Nth tab of the focused host while it lists tabs, otherwise the Nth visible surface), and find in terminal. Each action SHALL have a default chord and a current chord. The Settings Hotkeys section SHALL list every action with its default and current chord, using platform-appropriate key labels.

#### Scenario: Catalog lists defaults and current bindings
- **WHEN** the Hotkeys section renders with no overrides
- **THEN** each action shows the same chord as both its default and its current binding

#### Scenario: Overridden row still shows the default
- **WHEN** an action has a custom chord
- **THEN** its row shows the custom chord as current and still shows the documented default chord

#### Scenario: Defaults are platform-aware
- **WHEN** the app runs on macOS
- **THEN** default chords use Command, and on other platforms the same defaults use Control

### Requirement: Default chords

The default bindings SHALL be: toggle sidebar `Mod+B`; toggle right zone `Mod+J`; activate surfaces 1 through 9 `Mod+1` through `Mod+9`; activate surface 10 `Mod+0`; find in terminal `Mod+F`. `Mod` SHALL resolve to Command on macOS and Control elsewhere. The surface-activate chords SHALL target the focused pane host while it lists tabs — `Mod+1` activating its first tab — and SHALL open the Nth visible surface in its current zone otherwise.

#### Scenario: Existing shell chords are the defaults
- **WHEN** the user has no overrides
- **THEN** `Mod+B` toggles the sidebar, `Mod+J` toggles the right zone, and `Mod+1` through `Mod+0` are bound to surface positions 1 through 10

#### Scenario: Digit defaults switch the focused host's tabs
- **WHEN** a host that lists at least three tabs has focus and the user presses `Mod+3`
- **THEN** the host's third tab becomes the shown tab and no rail surface changes

#### Scenario: Digit defaults fall back to the rail order
- **WHEN** the focused host lists no tabs, or no host is focused, and the user presses `Mod+3` with at least three visible surfaces
- **THEN** the third visible surface becomes active in its current zone

#### Scenario: Terminal find is bound by default
- **WHEN** a terminal has focus and the user presses `Mod+F`
- **THEN** the terminal find bar opens

### Requirement: Capturing a custom chord

The Hotkeys section SHALL capture a replacement chord by recording the next key combination, without requiring the user to type the chord's name. A recorded chord SHALL consist of one non-modifier key plus zero or more of Meta, Control, Alt, and Shift, and SHALL include Meta, Control, or Alt. Modifier-only presses and chords outside that shape SHALL be rejected with an inline message and SHALL leave the existing binding unchanged.

#### Scenario: Recording replaces the binding
- **WHEN** the user activates Change for toggle sidebar and presses `Ctrl+Alt+K` on Linux
- **THEN** toggle sidebar's current chord becomes `Ctrl+Alt+K` and the change is persisted immediately

#### Scenario: Modifier-only press is ignored
- **WHEN** the capture control is recording and the user presses only Shift
- **THEN** recording continues and no binding changes

#### Scenario: Unmodified key is rejected
- **WHEN** the user records a letter with no Meta, Control, or Alt modifier
- **THEN** an inline message explains that a modifier is required and the previous binding remains

### Requirement: Binding conflicts are rejected

An effective binding SHALL be unique across the catalog. When a recorded chord equals another action's current chord, the app SHALL reject the change, SHALL identify the action that already owns the chord, and SHALL keep both bindings unchanged.

#### Scenario: Duplicate chord is refused
- **WHEN** the user tries to bind toggle right zone to the chord currently used by toggle sidebar
- **THEN** the change is rejected and the message names toggle sidebar as the owner

#### Scenario: Same chord as a default is allowed when free
- **WHEN** the user binds an action to a chord that is another action's default but not that action's current chord
- **THEN** the binding is accepted because effective bindings remain unique

### Requirement: Overrides persist and reset

Custom chords SHALL persist per device and SHALL take effect immediately without a reload. An action SHALL be resettable to its default individually, and the section SHALL offer a reset-all control. Removing an override SHALL restore the default's effect immediately.

#### Scenario: Custom chord survives reload
- **WHEN** the user rebinds toggle sidebar and reloads the app
- **THEN** the custom chord still toggles the sidebar and the Hotkeys section shows it

#### Scenario: Reset one action
- **WHEN** the user resets an overridden action
- **THEN** that action returns to its default chord while other overrides remain

#### Scenario: Reset all actions
- **WHEN** the user activates reset-all
- **THEN** every override is removed and the default chords are in effect

### Requirement: Effective bindings drive both scopes

The shell SHALL match global actions against the effective catalog, and a focused terminal SHALL match the find action against the same catalog. A matched chord SHALL suppress the browser's own handling of that combination. When a terminal has focus, shell actions SHALL NOT also fire for the same chord.

#### Scenario: Rebound sidebar chord works globally
- **WHEN** the user rebinds toggle sidebar to `Ctrl+Alt+B` and presses it outside a terminal
- **THEN** the sidebar toggles and the browser default for that chord is suppressed

#### Scenario: Rebound find chord works in a terminal
- **WHEN** the user rebinds find in terminal and presses the new chord while a terminal is focused
- **THEN** the find bar opens and the shell does not also handle that chord

#### Scenario: Find chord is inert when find is unavailable
- **WHEN** no terminal surface is focused and the user presses the find-in-terminal chord
- **THEN** nothing opens
