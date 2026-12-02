use std::{
    collections::HashMap,
    path::{Path, PathBuf},
};

use super::{
    error::CatalogError,
    types::{IconThemesDocument, ThemeVariant, ThemesDocument},
};

/// The loaded, validated built-in appearance catalog: both discovery
/// documents plus the glyph asset index. Constructed once at startup via
/// [`ThemeCatalog::load`]; a missing or invalid catalog yields a
/// [`CatalogError`] and the server registers no catalog at all (never a
/// partial catalog).
#[derive(Debug)]
pub struct ThemeCatalog {
    dir: PathBuf,
    themes: ThemesDocument,
    icon_themes: IconThemesDocument,
    /// icon-theme id → glyph id → asset file name. Every key and value was
    /// validated as a plain relative file name at load, so joining them
    /// under `dir/icons/` cannot escape the catalog.
    assets: HashMap<String, HashMap<String, String>>,
}

impl ThemeCatalog {
    /// Read `themes.json` + `icon-themes.json` from `dir` and validate the
    /// whole catalog. Any failure — unreadable document, malformed JSON, a
    /// broken integrity rule, a missing glyph asset — rejects the catalog
    /// as a whole with a [`CatalogError`] naming the offending record.
    pub async fn load(dir: &Path) -> Result<Self, CatalogError> {
        let themes_text = read_document(dir, "themes.json").await?;
        let themes: ThemesDocument = serde_json::from_str(&themes_text)
            .map_err(|error| CatalogError::themes(None, format!("invalid JSON: {error}")))?;
        let icon_themes_text = read_document(dir, "icon-themes.json").await?;
        let icon_themes: IconThemesDocument = serde_json::from_str(&icon_themes_text)
            .map_err(|error| CatalogError::icon_themes(None, format!("invalid JSON: {error}")))?;

        validate_themes(&themes)?;
        let assets = validate_icon_themes(dir, &icon_themes).await?;

        Ok(Self {
            dir: dir.to_path_buf(),
            themes,
            icon_themes,
            assets,
        })
    }

    /// The loaded `themes.json` payload.
    pub fn themes(&self) -> &ThemesDocument {
        &self.themes
    }

    /// The loaded `icon-themes.json` payload.
    pub fn icon_themes(&self) -> &IconThemesDocument {
        &self.icon_themes
    }

    /// Resolve a catalog glyph reference to its asset path. Only catalog
    /// data reaches the filesystem: the request's theme/glyph segments are
    /// a map lookup against validated data — never joined to disk — so a
    /// `..` or separator payload simply misses.
    pub fn asset_path(&self, icon_theme: &str, glyph: &str) -> Option<PathBuf> {
        let asset = self.assets.get(icon_theme)?.get(glyph)?;
        Some(self.dir.join("icons").join(icon_theme).join(asset))
    }
}

async fn read_document(dir: &Path, name: &str) -> Result<String, CatalogError> {
    let path = dir.join(name);
    tokio::fs::read_to_string(&path).await.map_err(|error| {
        let message = format!("cannot read {}: {error}", path.display());
        if name == "themes.json" {
            CatalogError::themes(None, message)
        } else {
            CatalogError::icon_themes(None, message)
        }
    })
}

// ---------------------------------------------------------------------------
// Validation (design D6). Every rule rejects the whole catalog; the error
// names the offending theme or icon-theme record.
// ---------------------------------------------------------------------------

fn validate_themes(document: &ThemesDocument) -> Result<(), CatalogError> {
    let mut seen = std::collections::HashSet::new();
    for theme in &document.themes {
        if theme.id.trim().is_empty() {
            return Err(CatalogError::themes(None, "a theme id must not be empty"));
        }
        if !seen.insert(theme.id.as_str()) {
            return Err(CatalogError::themes(
                Some(theme.id.clone()),
                "duplicate theme id",
            ));
        }
        if theme.name.trim().is_empty() {
            return Err(CatalogError::themes(
                Some(theme.id.clone()),
                "the theme name must not be empty",
            ));
        }
        if theme.variants.light.is_none() && theme.variants.dark.is_none() {
            return Err(CatalogError::themes(
                Some(theme.id.clone()),
                "the theme declares no variant (at least one of variants.light/variants.dark is required)",
            ));
        }
        for (mode, variant) in [
            ("light", theme.variants.light.as_ref()),
            ("dark", theme.variants.dark.as_ref()),
        ] {
            if let Some(variant) = variant {
                validate_variant(&theme.id, mode, variant)?;
            }
        }
    }
    Ok(())
}

fn validate_variant(
    theme_id: &str,
    mode: &str,
    variant: &ThemeVariant,
) -> Result<(), CatalogError> {
    let fail = |message: String| CatalogError::themes(Some(theme_id.to_string()), message);
    if variant.inherits_defaults && variant.tokens.is_some() {
        return Err(fail(format!(
            "variant `{mode}` sets inheritsDefaults but carries a tokens map (expected tokens: null)"
        )));
    }
    if !variant.inherits_defaults && variant.tokens.is_none() {
        return Err(fail(format!(
            "variant `{mode}` does not inherit the kit defaults but carries no tokens map"
        )));
    }
    let terminal = &variant.terminal;
    if terminal.ansi.len() != 16 {
        return Err(fail(format!(
            "variant `{mode}` terminal palette has {} ANSI entries, expected exactly 16",
            terminal.ansi.len()
        )));
    }
    for (field, value) in [
        ("background", &terminal.background),
        ("foreground", &terminal.foreground),
        ("cursor", &terminal.cursor),
        ("cursorAccent", &terminal.cursor_accent),
        ("selection", &terminal.selection),
    ] {
        if !is_valid_color(value) {
            return Err(fail(format!(
                "variant `{mode}` terminal {field} `{value}` is not a hex or rgb()/rgba() color"
            )));
        }
    }
    for (index, entry) in terminal.ansi.iter().enumerate() {
        if !is_valid_color(entry) {
            return Err(fail(format!(
                "variant `{mode}` terminal ansi[{index}] `{entry}` is not a hex or rgb()/rgba() color"
            )));
        }
    }
    if let Some(tokens) = &variant.tokens {
        for (key, value) in tokens {
            if !is_valid_color(value) {
                return Err(fail(format!(
                    "variant `{mode}` token `{key}` value `{value}` is not a hex or rgb()/rgba() color"
                )));
            }
        }
    }
    Ok(())
}

/// Minimal color shape validation: `#RGB`/`#RRGGBB`/`#RRGGBBAA` hex, or an
/// `rgb()`/`rgba()` functional form. Named colors (`red`) and other CSS
/// syntaxes are rejected so a malformed palette can never ship.
fn is_valid_color(value: &str) -> bool {
    let value = value.trim();
    if let Some(hex) = value.strip_prefix('#') {
        return matches!(hex.len(), 3 | 6 | 8) && hex.bytes().all(|b| b.is_ascii_hexdigit());
    }
    (value.starts_with("rgb(") || value.starts_with("rgba(")) && value.ends_with(')')
}

async fn validate_icon_themes(
    dir: &Path,
    document: &IconThemesDocument,
) -> Result<HashMap<String, HashMap<String, String>>, CatalogError> {
    let mut seen = std::collections::HashSet::new();
    let mut assets = HashMap::new();
    for icon_theme in &document.icon_themes {
        let fail =
            |message: String| CatalogError::icon_themes(Some(icon_theme.id.clone()), message);
        if icon_theme.id.trim().is_empty() {
            return Err(CatalogError::icon_themes(
                None,
                "an icon-theme id must not be empty",
            ));
        }
        if !seen.insert(icon_theme.id.as_str()) {
            return Err(fail("duplicate icon-theme id".to_string()));
        }
        // The id is joined under `icons/` for asset delivery, so it must be
        // a plain relative name too.
        check_plain_name(&icon_theme.id, "icon-theme id", &icon_theme.id)?;
        if icon_theme.name.trim().is_empty() {
            return Err(fail("the icon-theme name must not be empty".to_string()));
        }

        let mut theme_assets = HashMap::new();
        for (glyph_id, definition) in &icon_theme.glyphs {
            check_plain_name(&icon_theme.id, "glyph id", glyph_id)?;
            check_plain_name(&icon_theme.id, "asset file name", &definition.asset)?;
            let path = dir
                .join("icons")
                .join(&icon_theme.id)
                .join(&definition.asset);
            let is_file = tokio::fs::metadata(&path)
                .await
                .map(|metadata| metadata.is_file())
                .unwrap_or(false);
            if !is_file {
                return Err(fail(format!(
                    "glyph `{glyph_id}` asset `{}` does not exist under icons/{}/",
                    definition.asset, icon_theme.id
                )));
            }
            theme_assets.insert(glyph_id.clone(), definition.asset.clone());
        }

        // Every rule target, when non-null, must be a defined glyph.
        for (map_name, rules) in [
            ("fileNames", &icon_theme.file_names),
            ("fileExtensions", &icon_theme.file_extensions),
            ("folderNames", &icon_theme.folder_names),
            ("folderNamesExpanded", &icon_theme.folder_names_expanded),
        ] {
            for (key, target) in rules {
                if !icon_theme.glyphs.contains_key(target) {
                    return Err(fail(format!(
                        "{map_name} rule `{key}` targets undefined glyph `{target}`"
                    )));
                }
            }
        }
        for (field, target) in [
            ("defaults.file", &icon_theme.defaults.file),
            ("defaults.folder", &icon_theme.defaults.folder),
            (
                "defaults.folderExpanded",
                &icon_theme.defaults.folder_expanded,
            ),
            ("defaults.rootFolder", &icon_theme.defaults.root_folder),
            (
                "defaults.rootFolderExpanded",
                &icon_theme.defaults.root_folder_expanded,
            ),
        ] {
            if let Some(target) = target {
                if !icon_theme.glyphs.contains_key(target) {
                    return Err(fail(format!("{field} targets undefined glyph `{target}`")));
                }
            }
        }

        assets.insert(icon_theme.id.clone(), theme_assets);
    }
    Ok(assets)
}

/// Asset safety: glyph ids and asset file names must be plain relative file
/// names — no separators, no parent references — so a catalog can never
/// point the asset route outside `icons/<theme>/`.
fn check_plain_name(icon_theme_id: &str, kind: &str, value: &str) -> Result<(), CatalogError> {
    if value.is_empty() || value.contains('/') || value.contains('\\') || value.contains("..") {
        return Err(CatalogError::icon_themes(
            Some(icon_theme_id.to_string()),
            format!("{kind} `{value}` is not a plain relative file name"),
        ));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Test fixtures: a tiny hand-built catalog in the pinned v1 format (the real
// one is generated into `build-in/catalog/` by scripts/generate-theme-catalog.mjs).
// ---------------------------------------------------------------------------

#[cfg(test)]
pub(crate) fn fixture_themes_json() -> serde_json::Value {
    let terminal = |background: &str, foreground: &str| {
        serde_json::json!({
            "background": background,
            "foreground": foreground,
            "cursor": foreground,
            "cursorAccent": background,
            "selection": "#00000033",
            "ansi": [
                "#000000", "#aa0000", "#00aa00", "#aa5500",
                "#0000aa", "#aa00aa", "#00aaaa", "#aaaaaa",
                "#555555", "#ff5555", "#55ff55", "#ffff55",
                "#5555ff", "#ff55ff", "#55ffff", "#ffffff"
            ]
        })
    };
    serde_json::json!({
        "version": 1,
        "defaultThemeId": "fixture-default",
        "themes": [
            {
                "id": "fixture-default",
                "name": "Fixture Default",
                "description": null,
                "variants": {
                    "light": {
                        "editorTheme": null,
                        "inheritsDefaults": true,
                        "tokens": null,
                        "terminal": terminal("#ffffff", "#111111")
                    },
                    "dark": {
                        "editorTheme": null,
                        "inheritsDefaults": true,
                        "tokens": null,
                        "terminal": terminal("#121212", "#eeeeee")
                    }
                }
            },
            {
                "id": "fixture-dark",
                "name": "Fixture Dark",
                "description": "Dark-only fixture theme",
                "variants": {
                    "light": null,
                    "dark": {
                        "editorTheme": "fixture-editor",
                        "inheritsDefaults": false,
                        "tokens": {
                            "--background": "#121212",
                            "--foreground": "#eeeeee",
                            "--primary": "rgb(80, 160, 255)"
                        },
                        "terminal": terminal("#121212", "#eeeeee")
                    }
                }
            }
        ]
    })
}

#[cfg(test)]
pub(crate) fn fixture_icon_themes_json() -> serde_json::Value {
    serde_json::json!({
        "version": 1,
        "defaultIconThemeId": "fixture-icons",
        "iconThemes": [
            {
                "id": "fixture-icons",
                "name": "Fixture Icons",
                "glyphs": {
                    "file": { "asset": "file.svg" },
                    "folder": { "asset": "folder.svg" },
                    "rust": { "asset": "rust.png" }
                },
                "defaults": {
                    "file": "file",
                    "folder": "folder",
                    "folderExpanded": "folder",
                    "rootFolder": "folder",
                    "rootFolderExpanded": "folder"
                },
                "fileNames": { "cargo.toml": "rust" },
                "fileExtensions": { "rs": "rust" },
                "folderNames": {},
                "folderNamesExpanded": {}
            }
        ]
    })
}

/// The fixture glyph artwork: two SVGs and one PNG so both content types
/// are exercised.
#[cfg(test)]
pub(crate) const FIXTURE_SVG: &str = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><path fill="#64748B" d="M0 0h16v16H0z"/></svg>"##;

#[cfg(test)]
pub(crate) const FIXTURE_PNG: &[u8] = b"\x89PNG\r\n\x1a\nfixture-png";

/// Materialize the fixture catalog under `dir`.
#[cfg(test)]
pub(crate) async fn write_fixture_catalog(dir: &Path) {
    write_fixture_catalog_with(dir, fixture_themes_json(), fixture_icon_themes_json()).await;
}

/// Materialize a catalog under `dir` from caller-mutated documents.
#[cfg(test)]
pub(crate) async fn write_fixture_catalog_with(
    dir: &Path,
    themes: serde_json::Value,
    icon_themes: serde_json::Value,
) {
    let icons = dir.join("icons").join("fixture-icons");
    tokio::fs::create_dir_all(&icons).await.unwrap();
    tokio::fs::write(icons.join("file.svg"), FIXTURE_SVG)
        .await
        .unwrap();
    tokio::fs::write(icons.join("folder.svg"), FIXTURE_SVG)
        .await
        .unwrap();
    tokio::fs::write(icons.join("rust.png"), FIXTURE_PNG)
        .await
        .unwrap();
    tokio::fs::write(
        dir.join("themes.json"),
        serde_json::to_string_pretty(&themes).unwrap(),
    )
    .await
    .unwrap();
    tokio::fs::write(
        dir.join("icon-themes.json"),
        serde_json::to_string_pretty(&icon_themes).unwrap(),
    )
    .await
    .unwrap();
}

#[cfg(test)]
mod tests {
    use std::path::PathBuf;
    use std::sync::atomic::{AtomicU64, Ordering};

    use super::*;

    static TEMP_DIR_ID: AtomicU64 = AtomicU64::new(0);

    async fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "ttyx-theme-catalog-test-{}-{}-{}",
            std::process::id(),
            TEMP_DIR_ID.fetch_add(1, Ordering::SeqCst),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let _ = tokio::fs::remove_dir_all(&dir).await;
        tokio::fs::create_dir_all(&dir).await.unwrap();
        dir
    }

    /// Load from freshly-written fixture documents, expecting the catalog
    /// error whose message contains `needle`.
    async fn expect_rejection(
        dir: &Path,
        themes: serde_json::Value,
        icon_themes: serde_json::Value,
        needle: &str,
    ) -> CatalogError {
        write_fixture_catalog_with(dir, themes, icon_themes).await;
        let error = ThemeCatalog::load(dir)
            .await
            .expect_err("catalog must be rejected");
        assert!(
            error.message.contains(needle),
            "error `{}` must mention `{needle}`",
            error.message
        );
        error
    }

    #[tokio::test]
    async fn valid_catalog_loads_and_resolves_assets() {
        let dir = temp_dir().await;
        write_fixture_catalog(&dir).await;

        let catalog = ThemeCatalog::load(&dir).await.expect("valid catalog loads");
        assert_eq!(catalog.themes().version, 1);
        assert_eq!(catalog.themes().default_theme_id, "fixture-default");
        assert_eq!(catalog.themes().themes.len(), 2);
        let dark = &catalog.themes().themes[1];
        assert_eq!(dark.id, "fixture-dark");
        assert!(dark.variants.light.is_none());
        let dark_variant = dark.variants.dark.as_ref().unwrap();
        assert!(!dark_variant.inherits_defaults);
        assert_eq!(dark_variant.terminal.ansi.len(), 16);

        assert_eq!(catalog.icon_themes().default_icon_theme_id, "fixture-icons");
        assert_eq!(catalog.icon_themes().icon_themes.len(), 1);

        let asset = catalog
            .asset_path("fixture-icons", "rust")
            .expect("known glyph resolves");
        assert_eq!(
            asset,
            dir.join("icons").join("fixture-icons").join("rust.png")
        );
        assert!(catalog.asset_path("fixture-icons", "ghost").is_none());
        assert!(catalog.asset_path("ghost-theme", "rust").is_none());
        // A traversal payload is a plain map miss, never a filesystem escape.
        assert!(catalog
            .asset_path("fixture-icons", "..%2f..%2fetc")
            .is_none());
        assert!(catalog.asset_path("..", "rust").is_none());

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn duplicate_theme_id_is_rejected() {
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        let duplicate = themes["themes"][0].clone();
        themes["themes"].as_array_mut().unwrap().push(duplicate);
        let error = expect_rejection(
            &dir,
            themes,
            fixture_icon_themes_json(),
            "duplicate theme id",
        )
        .await;
        assert_eq!(error.record.as_deref(), Some("fixture-default"));

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn malformed_color_is_rejected() {
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        themes["themes"][0]["variants"]["light"]["terminal"]["background"] =
            serde_json::json!("red");
        let error = expect_rejection(
            &dir,
            themes,
            fixture_icon_themes_json(),
            "not a hex or rgb()/rgba() color",
        )
        .await;
        assert_eq!(error.record.as_deref(), Some("fixture-default"));

        // A malformed token value rejects the catalog too.
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        themes["themes"][1]["variants"]["dark"]["tokens"]["--background"] =
            serde_json::json!("not-a-color");
        expect_rejection(
            &dir,
            themes,
            fixture_icon_themes_json(),
            "not a hex or rgb()/rgba() color",
        )
        .await;

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn color_shape_validation_accepts_hex_and_rgb_forms() {
        for valid in [
            "#fff",
            "#FFFFFF",
            "#12121280",
            "rgb(1,2,3)",
            "rgba(1,2,3,0.5)",
        ] {
            assert!(is_valid_color(valid), "{valid}");
        }
        for invalid in [
            "red",
            "#12",
            "#12345",
            "#1234567",
            "hsl(0,0%,0%)",
            "",
            "#gggggg",
        ] {
            assert!(!is_valid_color(invalid), "{invalid}");
        }
    }

    #[tokio::test]
    async fn short_ansi_table_is_rejected() {
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        themes["themes"][0]["variants"]["light"]["terminal"]["ansi"]
            .as_array_mut()
            .unwrap()
            .pop();
        let error = expect_rejection(
            &dir,
            themes,
            fixture_icon_themes_json(),
            "expected exactly 16",
        )
        .await;
        assert_eq!(error.record.as_deref(), Some("fixture-default"));

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn inherits_defaults_must_pair_with_a_null_tokens_map() {
        // inheritsDefaults: false with tokens: null.
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        themes["themes"][0]["variants"]["light"]["inheritsDefaults"] = serde_json::json!(false);
        let error =
            expect_rejection(&dir, themes, fixture_icon_themes_json(), "no tokens map").await;
        assert_eq!(error.record.as_deref(), Some("fixture-default"));

        // inheritsDefaults: true with a non-null tokens map.
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        themes["themes"][0]["variants"]["light"]["tokens"] =
            serde_json::json!({"--background": "#ffffff"});
        let error = expect_rejection(
            &dir,
            themes,
            fixture_icon_themes_json(),
            "expected tokens: null",
        )
        .await;
        assert_eq!(error.record.as_deref(), Some("fixture-default"));

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn theme_without_variants_is_rejected() {
        let dir = temp_dir().await;
        let mut themes = fixture_themes_json();
        themes["themes"][1]["variants"] = serde_json::json!({ "light": null, "dark": null });
        let error = expect_rejection(
            &dir,
            themes,
            fixture_icon_themes_json(),
            "declares no variant",
        )
        .await;
        assert_eq!(error.record.as_deref(), Some("fixture-dark"));

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn rule_targeting_undefined_glyph_is_rejected() {
        let dir = temp_dir().await;
        let mut icon_themes = fixture_icon_themes_json();
        icon_themes["iconThemes"][0]["fileExtensions"]["rs"] = serde_json::json!("ghost-glyph");
        let error =
            expect_rejection(&dir, fixture_themes_json(), icon_themes, "undefined glyph").await;
        assert_eq!(error.record.as_deref(), Some("fixture-icons"));

        // Same for a defaults target.
        let dir = temp_dir().await;
        let mut icon_themes = fixture_icon_themes_json();
        icon_themes["iconThemes"][0]["defaults"]["folder"] = serde_json::json!("ghost-glyph");
        let error =
            expect_rejection(&dir, fixture_themes_json(), icon_themes, "undefined glyph").await;
        assert_eq!(error.record.as_deref(), Some("fixture-icons"));

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn missing_asset_file_is_rejected() {
        let dir = temp_dir().await;
        write_fixture_catalog(&dir).await;
        tokio::fs::remove_file(dir.join("icons").join("fixture-icons").join("rust.png"))
            .await
            .unwrap();
        let error = ThemeCatalog::load(&dir)
            .await
            .expect_err("missing asset must reject the catalog");
        assert_eq!(error.record.as_deref(), Some("fixture-icons"));
        assert!(
            error.message.contains("does not exist"),
            "{}",
            error.message
        );

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn parent_reference_in_glyph_id_is_rejected() {
        let dir = temp_dir().await;
        let mut icon_themes = fixture_icon_themes_json();
        icon_themes["iconThemes"][0]["glyphs"]["../escape"] =
            serde_json::json!({"asset": "file.svg"});
        let error = expect_rejection(
            &dir,
            fixture_themes_json(),
            icon_themes,
            "not a plain relative file name",
        )
        .await;
        assert_eq!(error.record.as_deref(), Some("fixture-icons"));

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[tokio::test]
    async fn unsafe_asset_file_name_is_rejected() {
        for asset in ["a/b.svg", "a\\b.svg", "..\\up.svg", ""] {
            let dir = temp_dir().await;
            let mut icon_themes = fixture_icon_themes_json();
            icon_themes["iconThemes"][0]["glyphs"]["rust"]["asset"] = serde_json::json!(asset);
            expect_rejection(
                &dir,
                fixture_themes_json(),
                icon_themes,
                "not a plain relative file name",
            )
            .await;
            let _ = tokio::fs::remove_dir_all(&dir).await;
        }
    }

    #[tokio::test]
    async fn missing_documents_are_rejected() {
        let dir = temp_dir().await;
        let error = ThemeCatalog::load(&dir)
            .await
            .expect_err("empty dir must reject");
        assert_eq!(error.document, "themes.json");
        assert!(error.message.contains("cannot read"), "{}", error.message);

        write_fixture_catalog(&dir).await;
        tokio::fs::remove_file(dir.join("icon-themes.json"))
            .await
            .unwrap();
        let error = ThemeCatalog::load(&dir)
            .await
            .expect_err("missing icon document must reject");
        assert_eq!(error.document, "icon-themes.json");

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
