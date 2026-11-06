//! The server-registered built-in appearance catalog (design D6/D7 of
//! `register-builtin-theme-catalog`): loads and validates the generated
//! `themes.json` + `icon-themes.json` + `icons/` artifact once at startup,
//! and serves it through the authenticated appearance routes. A missing or
//! invalid catalog never blocks the server — the routes answer
//! `503 {"code":"theme_catalog_unavailable"}` instead.

mod catalog;
mod error;
mod http;
mod types;

#[allow(unused_imports)]
pub use catalog::ThemeCatalog;
#[allow(unused_imports)]
pub use error::CatalogError;
#[allow(unused_imports)]
pub use http::{icon_asset_handler, icon_themes_handler, themes_handler};
#[allow(unused_imports)]
pub use types::{
    GlyphDefinition, IconDefaults, IconThemeRecord, IconThemesDocument, TerminalPalette,
    ThemeRecord, ThemeVariant, ThemeVariants, ThemesDocument,
};

#[cfg(test)]
#[allow(unused_imports)]
pub(crate) use catalog::{write_fixture_catalog, FIXTURE_PNG, FIXTURE_SVG};
