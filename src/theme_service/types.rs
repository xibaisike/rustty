use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

// Serde types for the pinned built-in appearance catalog format (v1), as
// produced by `scripts/generate-theme-catalog.mjs` into `build-in/catalog/`.
// The server never writes these documents; `Serialize` exists so the HTTP
// layer can answer the discovery routes with the loaded records.

/// The `themes.json` document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemesDocument {
    pub version: u32,
    pub default_theme_id: String,
    pub themes: Vec<ThemeRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemeRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    pub variants: ThemeVariants,
}

/// Variant availability is explicit: a dark-only theme carries
/// `light: null` rather than omitting the key.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ThemeVariants {
    #[serde(default)]
    pub light: Option<ThemeVariant>,
    #[serde(default)]
    pub dark: Option<ThemeVariant>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeVariant {
    #[serde(default)]
    pub editor_theme: Option<String>,
    /// `true` (and `tokens: null`) means the chrome inherits the design
    /// kit's default token blocks; `false` requires a full token map.
    pub inherits_defaults: bool,
    #[serde(default)]
    pub tokens: Option<BTreeMap<String, String>>,
    pub terminal: TerminalPalette,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TerminalPalette {
    pub background: String,
    pub foreground: String,
    pub cursor: String,
    pub cursor_accent: String,
    pub selection: String,
    /// Exactly sixteen entries; validated at load time.
    pub ansi: Vec<String>,
}

/// The `icon-themes.json` document.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconThemesDocument {
    pub version: u32,
    pub default_icon_theme_id: String,
    pub icon_themes: Vec<IconThemeRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconThemeRecord {
    pub id: String,
    pub name: String,
    /// glyph id → artwork file name (plain relative name, validated).
    pub glyphs: BTreeMap<String, GlyphDefinition>,
    pub defaults: IconDefaults,
    #[serde(default)]
    pub file_names: BTreeMap<String, String>,
    #[serde(default)]
    pub file_extensions: BTreeMap<String, String>,
    #[serde(default)]
    pub folder_names: BTreeMap<String, String>,
    #[serde(default)]
    pub folder_names_expanded: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GlyphDefinition {
    pub asset: String,
}

/// Fallback glyph ids for unresolved names. Absent manifest keys are
/// recorded as explicit `null`s by the generator.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IconDefaults {
    #[serde(default)]
    pub file: Option<String>,
    #[serde(default)]
    pub folder: Option<String>,
    #[serde(default)]
    pub folder_expanded: Option<String>,
    #[serde(default)]
    pub root_folder: Option<String>,
    #[serde(default)]
    pub root_folder_expanded: Option<String>,
}
