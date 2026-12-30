//! The browser extension host's opt-in as the server holds it.
//!
//! `--browser-extension-host` is the default; a choice stored here overrides
//! it, so a toggle in Settings survives a restart of the ttyx server. An
//! absent, unreadable or foreign file holds no choice and the flag decides.

use serde::{Deserialize, Serialize};

use crate::Config;

const FILE: &str = "ttyx-settings.json";

#[derive(Serialize, Deserialize)]
struct Stored {
    #[serde(rename = "browserExtensionHost")]
    browser_extension_host: bool,
}

fn path(config: &Config) -> std::path::PathBuf {
    config.vscode_user_data_dir().join(FILE)
}

/// The stored choice, when the file holds one.
pub(crate) fn read(config: &Config) -> Option<bool> {
    let text = std::fs::read_to_string(path(config)).ok()?;
    serde_json::from_str::<Stored>(&text)
        .ok()
        .map(|stored| stored.browser_extension_host)
}

pub(crate) async fn write(config: &Config, enabled: bool) -> Result<(), String> {
    let path = path(config);
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| format!("cannot create {}: {error}", parent.display()))?;
    }
    let mut text = serde_json::to_string_pretty(&Stored {
        browser_extension_host: enabled,
    })
    .map_err(|error| format!("cannot encode the browser extension host setting: {error}"))?;
    text.push('\n');
    crate::file_service::atomic_replace(&path, text.as_bytes(), 0)
        .await
        .map_err(|error| {
            format!(
                "cannot store the browser extension host setting in {}: {}",
                path.display(),
                error.message
            )
        })
}
