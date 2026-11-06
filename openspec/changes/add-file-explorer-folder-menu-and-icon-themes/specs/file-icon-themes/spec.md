# Spec Delta

## Purpose

Defines the app's selectable file-icon theming: the built-in theme registry, the theme's persistence in the appearance store, the Settings → Appearance picker, and the file-facing surfaces the active theme paints.

## ADDED Requirements

### Requirement: Built-in icon theme registry

The app SHALL ship a registry of built-in file icon themes containing at least Simple — generic folder, open-folder, and file glyphs reproducing the pre-theme rendering — and File Types — per-kind glyphs and colors with a defined fallback. Each theme SHALL have a stable id and a display name, the registry SHALL admit new themes without consumer changes, and theme glyphs SHALL render through the kit's icon sprite.

#### Scenario: Simple reproduces the classic rendering
- **WHEN** the Simple theme is active
- **THEN** directories render the generic folder glyph (open while expanded) and files render the generic file glyph, matching the pre-theme appearance

#### Scenario: File Types distinguishes kinds
- **WHEN** the File Types theme is active
- **THEN** files with recognized names or extensions render their kind's glyph and color — for example code, markdown, JSON, image, audio, video, archive, PDF, and spreadsheet entries are visually distinct — and unrecognized names render the theme's fallback file glyph

### Requirement: Icon theme selection persists

The selected icon theme SHALL persist with the app's appearance selection on the current device and SHALL apply immediately on change without a reload. A missing, unknown, or corrupt stored theme id SHALL fall back to the default theme (Simple) without affecting the stored appearance mode or terminal palette family, and the fallback SHALL be overwritten by the next explicit selection.

#### Scenario: The selection survives a reload
- **WHEN** the user picks the File Types theme and reloads the app
- **THEN** file icons render with the File Types theme

#### Scenario: An unknown stored id falls back
- **WHEN** the stored appearance names an icon theme id that no registered theme has
- **THEN** the app renders the Simple theme and the stored mode and palette family still apply

### Requirement: Icon theme picker in Appearance settings

The Settings dialog's Appearance section SHALL present the registered icon themes as an accessible single-choice control showing each theme's display name and a sample of its glyphs. Choosing a theme SHALL apply it immediately; the section SHALL keep its existing immediate-apply behavior with no Save action.

#### Scenario: Picking a theme applies it at once
- **WHEN** the user selects a different icon theme in Settings → Appearance
- **THEN** the file tree visible behind the dialog re-renders with the new theme's glyphs without any save step

### Requirement: Themed icons across file-facing surfaces

The active icon theme SHALL paint file and folder icons in the file explorer tree rows (reflecting directory expansion), the filename search panel's result rows, and the tabs of file-path-backed surfaces (editor, notebook, diff). Terminal tabs and non-file chrome SHALL keep their existing icons. A theme change SHALL update all of these surfaces together.

#### Scenario: Tree, search, and tabs follow the theme
- **WHEN** the active icon theme changes while the explorer, a search result list, and an editor tab are visible
- **THEN** all three re-render their file icons with the new theme

#### Scenario: Non-file chrome is untouched
- **WHEN** any icon theme is active
- **THEN** rail icons, toolbar controls, and terminal tabs render exactly as they do without the theme
