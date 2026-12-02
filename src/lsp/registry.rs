//! `--lsp-config` language-server preset registry (add-lsp-editor-integration
//! tasks 1.2/1.3; design D2/D3/D8).
//!
//! The sibling of the agent engine registry (`crate::config::EngineRegistry`):
//! the browser selects a preset by id and never sends argv, so command,
//! arguments, environment and working directory come only from this document.
//!
//! Registry discipline mirrors the engines document deliberately:
//! - only the `lsp` key of the shared JSON document is read — the same file
//!   may back `--engines-config` (design D3), and every other key belongs to
//!   another consumer;
//! - preset ids follow the engine-name charset rules exactly (shared through
//!   `crate::agent::engines::valid_name`);
//! - every preset carries a non-empty `cmd` and a non-empty `languages` map;
//! - unknown keys inside a preset are tolerated, so a document written by a
//!   newer build keeps loading;
//! - NUL bytes are rejected everywhere they could reach a syscall, and
//!   collection/string sizes are bounded so a broken document fails fast
//!   instead of exhausting memory at spawn time.
//!
//! Server-side-only data: `env` (secret-capable, resolved only at spawn) and
//! `max_memory_mb` (no RSS monitor in v1) never serialize toward a client.
//! Every wire projection is therefore a separate type ([`LspServerInfo`])
//! constructed explicitly, never `Serialize` on [`LspPreset`] itself.

use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::path::PathBuf;

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agent::engines::valid_name;
use crate::config::resolve_secret_refs;
use crate::editor::locate_in_path;

/// Bound on the number of presets in one document.
const MAX_PRESETS: usize = 256;
/// Bounds for the individual string fields. Generous enough for real command
/// lines and initialization blobs, small enough that a corrupt document is
/// rejected rather than parsed into a multi-megabyte template.
const MAX_NAME_LEN: usize = 128;
const MAX_CMD_LEN: usize = 4096;
const MAX_ARGS: usize = 256;
const MAX_ARG_LEN: usize = 8192;
const MAX_ENV: usize = 256;
const MAX_ENV_KEY_LEN: usize = 256;
const MAX_ENV_VALUE_LEN: usize = 16384;
const MAX_LANGUAGES: usize = 256;
const MAX_LANGUAGE_KEY_LEN: usize = 64;
const MAX_LANGUAGE_ID_LEN: usize = 64;
const MAX_ROOT_MARKERS: usize = 64;
const MAX_MARKER_LEN: usize = 256;
const MAX_INITIALIZATION_OPTIONS_BYTES: usize = 1024 * 1024;
const MAX_INSTALL_FIELD_LEN: usize = 4096;
const MAX_MEMORY_MB: u64 = 1024 * 1024;

/// One install hint shown in the settings UI: the command that installs the
/// language server and its documentation URL. Both are non-secret display
/// data (design D8/D10), so they *do* ship in the catalog projection.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct LspInstall {
    pub command: String,
    pub docs_url: String,
}

/// The wire shape of an install hint: camelCase like the rest of the public
/// projection (`docsUrl`), in contrast to the snake_case config document.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspInstallHint {
    pub command: String,
    pub docs_url: String,
}

impl From<&LspInstall> for LspInstallHint {
    fn from(install: &LspInstall) -> Self {
        Self {
            command: install.command.clone(),
            docs_url: install.docs_url.clone(),
        }
    }
}

/// One named language-server spawn template. Kept deliberately dumb data: the
/// server stays JSON-oblivious about what the child emits (design D2).
#[derive(Debug, Clone, PartialEq, Deserialize)]
pub struct LspPreset {
    /// Optional display name; absent = the preset id.
    #[serde(default)]
    pub name: Option<String>,
    /// Executable name or path (PATH lookup applies at spawn).
    pub cmd: String,
    /// Fixed arguments following the command. Client input never joins these.
    #[serde(default)]
    pub args: Vec<String>,
    /// Extra child environment. Values may embed `${secret:NAME}` references,
    /// resolved from the server environment at spawn time only.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Workspace extension (no dot) -> LSP `languageId` used in `didOpen`.
    pub languages: BTreeMap<String, String>,
    /// Directory markers walked up from the opened file to find the root.
    #[serde(default)]
    pub root_markers: Vec<String>,
    /// Arbitrary JSON forwarded to the client for `initialize` (design D8).
    #[serde(default)]
    pub initialization_options: Option<Value>,
    /// Install hint for the settings UI; absent = no hint.
    #[serde(default)]
    pub install: Option<LspInstall>,
    /// Server-side-only memory budget placeholder (RSS enforcement is
    /// deferred; the field is parsed so documents can carry it already).
    #[serde(default)]
    pub max_memory_mb: Option<u64>,
}

impl LspPreset {
    /// The display name: the explicit `name`, else the preset id.
    pub fn display_name<'a>(&'a self, id: &'a str) -> &'a str {
        self.name.as_deref().unwrap_or(id)
    }

    /// Client-safe catalog entry. Constructed field by field on purpose: a
    /// future server-side field cannot leak by accident (`env` and
    /// `max_memory_mb` have no counterpart here).
    pub fn public_info(&self, id: &str, detected: Option<PathBuf>) -> LspServerInfo {
        LspServerInfo {
            id: id.to_string(),
            name: self.display_name(id).to_string(),
            languages: self.languages.clone(),
            initialization_options: self.initialization_options.clone(),
            install: self.install.as_ref().map(LspInstallHint::from),
            detected: detected.map(|path| path.to_string_lossy().into_owned()),
        }
    }
}

/// One `GET /api/lsp/servers` entry (spec "Catalog and PATH detection
/// endpoint"). camelCase like `EnginePublicInfo`; `detected` is the absolute
/// path where the preset's `cmd` was found, or `null`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspServerInfo {
    pub id: String,
    pub name: String,
    pub languages: BTreeMap<String, String>,
    /// `null` when the preset has no initialization options (the pinned wire
    /// contract keeps the key present).
    pub initialization_options: Option<Value>,
    /// `null` when the preset has no install hint (key always present).
    pub install: Option<LspInstallHint>,
    /// Absolute path where the command was found, or `null`.
    pub detected: Option<String>,
}

/// The named-preset allowlist. Absent `lsp` section = empty registry (design
/// Migration Plan): the catalog answers an empty list, every spawn is
/// rejected, and the rest of the server behaves exactly as before.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LspRegistry {
    presets: BTreeMap<String, LspPreset>,
}

impl LspRegistry {
    /// Parse a JSON configuration document (e.g. the repository config.json)
    /// and keep its optional `lsp` object. `null`/absent = empty.
    pub fn from_config_json(text: &str) -> Result<Self, String> {
        let document: Value =
            serde_json::from_str(text).map_err(|error| format!("invalid JSON: {error}"))?;
        Self::from_config_value(&document)
    }

    /// `from_config_json` for an already-parsed document.
    pub fn from_config_value(document: &Value) -> Result<Self, String> {
        let Some(value) = document.get("lsp") else {
            return Ok(Self::default());
        };
        if value.is_null() {
            return Ok(Self::default());
        }
        let presets: BTreeMap<String, LspPreset> = serde_json::from_value(value.clone())
            .map_err(|error| format!("invalid `lsp` map: {error}"))?;
        if presets.len() > MAX_PRESETS {
            return Err(format!(
                "too many presets ({} > {MAX_PRESETS})",
                presets.len()
            ));
        }
        for (id, preset) in &presets {
            validate_preset(id, preset)?;
        }
        Ok(Self { presets })
    }

    /// The preset registered under `id`; `None` = unknown, which the bridge
    /// must reject without spawning anything (spec "Spawn by preset id only").
    pub fn get(&self, id: &str) -> Option<&LspPreset> {
        self.presets.get(id)
    }

    pub fn is_empty(&self) -> bool {
        self.presets.is_empty()
    }

    pub fn len(&self) -> usize {
        self.presets.len()
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.presets.keys().map(String::as_str)
    }

    /// Client-safe catalog listing with per-preset PATH detection, sorted by
    /// id. Detection runs inside this one call (spec: "All presets SHALL be
    /// detected within the one request"); the caller supplies the PATH value
    /// so tests never mutate the process-global environment.
    pub fn public_list(&self, detect_path: Option<&OsStr>) -> Vec<LspServerInfo> {
        self.presets
            .iter()
            .map(|(id, preset)| {
                let detected = locate_in_path(detect_path, &preset.cmd).map(detected_absolute);
                preset.public_info(id, detected)
            })
            .collect()
    }
}

/// The catalog promises an absolute path. `PATH` entries are normally
/// absolute already; a relative entry must not leak a relative result.
fn detected_absolute(found: PathBuf) -> PathBuf {
    if found.is_absolute() {
        return found;
    }
    match std::env::current_dir() {
        Ok(cwd) => cwd.join(found),
        Err(_) => found,
    }
}

fn has_nul(text: &str) -> bool {
    text.contains('\0')
}

/// Validate one preset, returning the first problem (fail-fast loading means
/// a named-but-invalid document never becomes a running server; the message
/// names the preset and field so an operator can fix the file).
fn validate_preset(id: &str, preset: &LspPreset) -> Result<(), String> {
    let at = |field: &str| format!("lsp preset `{id}`: {field}");
    if !valid_name(id) {
        return Err(format!(
            "lsp preset id `{id}` is invalid: ids start with a letter or digit \
             and use only letters, digits, `.`, `_`, `-` (max 64)"
        ));
    }
    if let Some(name) = &preset.name {
        if name.trim().is_empty() {
            return Err(at("name must not be empty when given"));
        }
        if has_nul(name) {
            return Err(at("name must not contain NUL bytes"));
        }
        if name.len() > MAX_NAME_LEN {
            return Err(at(&format!("name is limited to {MAX_NAME_LEN} bytes")));
        }
    }
    if preset.cmd.trim().is_empty() {
        return Err(at("cmd must not be empty"));
    }
    if has_nul(&preset.cmd) {
        return Err(at("cmd must not contain NUL bytes"));
    }
    if preset.cmd.len() > MAX_CMD_LEN {
        return Err(at(&format!("cmd is limited to {MAX_CMD_LEN} bytes")));
    }
    if preset.args.len() > MAX_ARGS {
        return Err(at(&format!("at most {MAX_ARGS} args are allowed")));
    }
    for (index, arg) in preset.args.iter().enumerate() {
        if has_nul(arg) {
            return Err(at(&format!("args.{index} must not contain NUL bytes")));
        }
        if arg.len() > MAX_ARG_LEN {
            return Err(at(&format!(
                "args.{index} is limited to {MAX_ARG_LEN} bytes"
            )));
        }
    }
    if preset.env.len() > MAX_ENV {
        return Err(at(&format!(
            "at most {MAX_ENV} environment entries are allowed"
        )));
    }
    for (key, value) in &preset.env {
        if key.trim().is_empty() {
            return Err(at("environment variable names must not be empty"));
        }
        if has_nul(key) || has_nul(value) {
            return Err(at(&format!("env.{key} must not contain NUL bytes")));
        }
        if key.len() > MAX_ENV_KEY_LEN {
            return Err(at(&format!(
                "environment variable name `{key}` is limited to {MAX_ENV_KEY_LEN} bytes"
            )));
        }
        if value.len() > MAX_ENV_VALUE_LEN {
            return Err(at(&format!(
                "env.{key} is limited to {MAX_ENV_VALUE_LEN} bytes"
            )));
        }
        // Syntax only: the secret must not need to exist yet, so an operator
        // can add the reference before the deployment sets the variable.
        if let Err(error) = resolve_secret_refs(value, &|_| Some(String::new())) {
            return Err(at(&format!(
                "env.{key}: malformed secret reference: {error}"
            )));
        }
    }
    if preset.languages.is_empty() {
        return Err(at("languages must not be empty"));
    }
    if preset.languages.len() > MAX_LANGUAGES {
        return Err(at(&format!(
            "at most {MAX_LANGUAGES} language entries are allowed"
        )));
    }
    for (extension, language_id) in &preset.languages {
        if extension.trim().is_empty() || language_id.trim().is_empty() {
            return Err(at("language extensions and ids must not be empty"));
        }
        if extension.contains('.') {
            return Err(at(&format!(
                "language extension `{extension}` must not contain a dot"
            )));
        }
        if has_nul(extension) || has_nul(language_id) {
            return Err(at("language extensions and ids must not contain NUL bytes"));
        }
        if extension.len() > MAX_LANGUAGE_KEY_LEN {
            return Err(at(&format!(
                "language extension `{extension}` is limited to {MAX_LANGUAGE_KEY_LEN} bytes"
            )));
        }
        if language_id.len() > MAX_LANGUAGE_ID_LEN {
            return Err(at(&format!(
                "language id `{language_id}` is limited to {MAX_LANGUAGE_ID_LEN} bytes"
            )));
        }
    }
    if preset.root_markers.len() > MAX_ROOT_MARKERS {
        return Err(at(&format!(
            "at most {MAX_ROOT_MARKERS} root markers are allowed"
        )));
    }
    for (index, marker) in preset.root_markers.iter().enumerate() {
        if marker.trim().is_empty() {
            return Err(at(&format!("root_markers.{index} must not be empty")));
        }
        if has_nul(marker) {
            return Err(at(&format!(
                "root_markers.{index} must not contain NUL bytes"
            )));
        }
        if marker.len() > MAX_MARKER_LEN {
            return Err(at(&format!(
                "root_markers.{index} is limited to {MAX_MARKER_LEN} bytes"
            )));
        }
    }
    if let Some(options) = &preset.initialization_options {
        let encoded = serde_json::to_vec(options)
            .map_err(|error| at(&format!("initialization_options cannot encode: {error}")))?;
        if encoded.len() > MAX_INITIALIZATION_OPTIONS_BYTES {
            return Err(at(&format!(
                "initialization_options are limited to {MAX_INITIALIZATION_OPTIONS_BYTES} bytes"
            )));
        }
    }
    if let Some(install) = &preset.install {
        if install.command.trim().is_empty() {
            return Err(at("install.command must not be empty"));
        }
        if install.docs_url.trim().is_empty() {
            return Err(at("install.docs_url must not be empty"));
        }
        if has_nul(&install.command) || has_nul(&install.docs_url) {
            return Err(at("install fields must not contain NUL bytes"));
        }
        if install.command.len() > MAX_INSTALL_FIELD_LEN {
            return Err(at(&format!(
                "install.command is limited to {MAX_INSTALL_FIELD_LEN} bytes"
            )));
        }
        if install.docs_url.len() > MAX_INSTALL_FIELD_LEN {
            return Err(at(&format!(
                "install.docs_url is limited to {MAX_INSTALL_FIELD_LEN} bytes"
            )));
        }
        if !install.docs_url.starts_with("https://") && !install.docs_url.starts_with("http://") {
            return Err(at("install.docs_url must start with http:// or https://"));
        }
    }
    if let Some(max_memory_mb) = preset.max_memory_mb {
        if max_memory_mb == 0 || max_memory_mb > MAX_MEMORY_MB {
            return Err(at(&format!(
                "max_memory_mb must be between 1 and {MAX_MEMORY_MB}"
            )));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn registry(value: serde_json::Value) -> Result<LspRegistry, String> {
        LspRegistry::from_config_value(&value)
    }

    fn full_preset() -> serde_json::Value {
        serde_json::json!({
            "rust-analyzer": {
                "name": "Rust",
                "cmd": "rust-analyzer",
                "args": ["--log-file", "/tmp/ra.log"],
                "env": { "CARGO_BUILD_JOBS": "2" },
                "languages": { "rs": "rust" },
                "root_markers": ["Cargo.toml"],
                "initialization_options": { "checkOnSave": false },
                "install": {
                    "command": "rustup component add rust-analyzer",
                    "docs_url": "https://rust-analyzer.github.io/book/installation.html"
                },
                "max_memory_mb": 3072
            }
        })
    }

    fn temp_dir(tag: &str) -> PathBuf {
        let unique = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "ttyx-lsp-registry-{tag}-{}-{unique}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[cfg(unix)]
    fn write_executable(path: &Path) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::write(path, b"#!/bin/sh\n").unwrap();
        let mut permissions = std::fs::metadata(path).unwrap().permissions();
        permissions.set_mode(0o755);
        std::fs::set_permissions(path, permissions).unwrap();
    }

    #[test]
    fn full_preset_document_parses_with_defaults_and_unknown_keys_ignored() {
        let mut document = full_preset();
        // A newer document carries fields this build does not know: tolerated
        // (spec "Newer document keeps loading").
        document["rust-analyzer"]["future_field"] = serde_json::json!({ "nested": true });
        // A minimal preset keeps every optional field defaulted.
        document["minimal"] =
            serde_json::json!({ "cmd": "true", "languages": { "txt": "plaintext" } });

        let registry = registry(serde_json::json!({ "lsp": document })).expect("registry parses");
        assert_eq!(registry.len(), 2);
        assert!(registry.get("ghost").is_none());

        let preset = registry.get("rust-analyzer").expect("registered");
        assert_eq!(preset.name.as_deref(), Some("Rust"));
        assert_eq!(preset.cmd, "rust-analyzer");
        assert_eq!(preset.args, vec!["--log-file", "/tmp/ra.log"]);
        assert_eq!(preset.env["CARGO_BUILD_JOBS"], "2");
        assert_eq!(preset.languages["rs"], "rust");
        assert_eq!(preset.root_markers, vec!["Cargo.toml"]);
        assert!(preset.initialization_options.is_some());
        assert_eq!(preset.max_memory_mb, Some(3072));
        assert!(preset.install.is_some());

        let minimal = registry.get("minimal").expect("registered");
        assert!(minimal.name.is_none());
        assert_eq!(minimal.display_name("minimal"), "minimal");
        assert!(minimal.args.is_empty());
        assert!(minimal.env.is_empty());
        assert!(minimal.root_markers.is_empty());
        assert!(minimal.initialization_options.is_none());
        assert!(minimal.install.is_none());
        assert!(minimal.max_memory_mb.is_none());
    }

    #[test]
    fn missing_or_null_lsp_section_yields_an_empty_registry() {
        // Migration Plan: absent lsp section = empty registry, routes stay up.
        for text in [
            r#"{"env": [], "args": [], "engines": {}}"#,
            r#"{"lsp": null}"#,
            r#"{"lsp": {}}"#,
        ] {
            let registry = LspRegistry::from_config_json(text).expect("parses");
            assert!(registry.is_empty(), "{text}");
            assert!(registry.public_list(None).is_empty());
        }
        // Keys outside `lsp` are ignored, including sibling registry keys.
        let registry = LspRegistry::from_config_json(&format!(
            r#"{{"engines": {{"x": {{"cmd": "x"}}}}, "lsp": {}}}"#,
            full_preset()
        ))
        .expect("parses");
        assert_eq!(registry.len(), 1);
    }

    #[test]
    fn preset_names_default_to_the_id_and_explicit_names_win() {
        let registry = registry(serde_json::json!({
            "lsp": {
                "un-named": { "cmd": "x", "languages": { "a": "b" } },
                "named": { "name": "Display Name", "cmd": "y", "languages": { "c": "d" } }
            }
        }))
        .expect("parses");
        let entries = registry.public_list(None);
        assert_eq!(entries[0].id, "named");
        assert_eq!(entries[0].name, "Display Name");
        assert_eq!(entries[1].id, "un-named");
        assert_eq!(entries[1].name, "un-named");
    }

    #[test]
    fn invalid_documents_are_rejected_with_the_offending_preset_named() {
        let cases: Vec<(&str, serde_json::Value)> = vec![
            (
                "empty cmd",
                serde_json::json!({ "cmd": "  ", "languages": { "a": "b" } }),
            ),
            (
                "empty languages",
                serde_json::json!({ "cmd": "x", "languages": {} }),
            ),
            (
                "dotted extension",
                serde_json::json!({ "cmd": "x", "languages": { ".rs": "rust" } }),
            ),
            (
                "bad secret reference",
                serde_json::json!({
                    "cmd": "x",
                    "languages": { "a": "b" },
                    "env": { "K": "${secret:}" }
                }),
            ),
            (
                "empty env key",
                serde_json::json!({
                    "cmd": "x",
                    "languages": { "a": "b" },
                    "env": { " ": "v" }
                }),
            ),
            (
                "empty marker",
                serde_json::json!({ "cmd": "x", "languages": { "a": "b" }, "root_markers": [" "] }),
            ),
            (
                "bad install url",
                serde_json::json!({
                    "cmd": "x",
                    "languages": { "a": "b" },
                    "install": { "command": "install-it", "docs_url": "ftp://nope" }
                }),
            ),
            (
                "zero memory",
                serde_json::json!({ "cmd": "x", "languages": { "a": "b" }, "max_memory_mb": 0 }),
            ),
        ];
        for (name, preset) in cases {
            let document = serde_json::json!({ "lsp": { "candidate": preset } });
            let error = registry(document).expect_err(name);
            assert!(error.contains("lsp preset `candidate`"), "{name}: {error}");
        }

        // A bad id fails before the preset body is even considered.
        let mut presets = serde_json::Map::new();
        presets.insert(
            "bad id".to_string(),
            serde_json::json!({ "cmd": "x", "languages": { "a": "b" } }),
        );
        let error = registry(serde_json::json!({ "lsp": presets })).expect_err("bad id");
        assert!(
            error.contains("`bad id`") && error.contains("invalid"),
            "{error}"
        );

        // Structurally invalid shapes never reach validation.
        for text in [
            "not json",
            r#"{"lsp": []}"#,
            r#"{"lsp": "nope"}"#,
            r#"{"lsp": {"a": 1}}"#,
            // A missing required field is a deserialization failure: still
            // fail-fast on the named file.
            r#"{"lsp": {"candidate": {"args": ["x"], "languages": {"a": "b"}}}}"#,
            r#"{"lsp": {"candidate": {"cmd": "x"}}}"#,
            r#"{"lsp": {"candidate": {"cmd": "x", "languages": {"a": "b"}, "install": {"command": "i"}}}}"#,
        ] {
            assert!(
                LspRegistry::from_config_json(text).is_err(),
                "must reject: {text}"
            );
        }
    }

    #[test]
    fn nul_bytes_are_rejected_in_every_spawn_relevant_field() {
        let base = serde_json::json!({ "cmd": "x", "languages": { "a": "b" } });
        let mut with_arg = base.clone();
        with_arg["args"] = serde_json::json!(["a\u{0}b"]);
        let mut with_env_value = base.clone();
        with_env_value["env"] = serde_json::json!({ "K": "v\u{0}" });
        let mut with_env_key = base.clone();
        with_env_key["env"] = serde_json::json!({ "K\u{0}": "v" });
        let mut with_language_id = base.clone();
        with_language_id["languages"] = serde_json::json!({ "txt": "plain\u{0}text" });
        let mut with_marker = base.clone();
        with_marker["root_markers"] = serde_json::json!(["Cargo\u{0}.toml"]);
        let mut with_install = base.clone();
        with_install["install"] = serde_json::json!({
            "command": "a\u{0}b",
            "docs_url": "https://example.test"
        });
        let mut with_cmd = base;
        with_cmd["cmd"] = serde_json::json!("a\u{0}b");
        for (name, preset) in [
            ("cmd", with_cmd),
            ("arg", with_arg),
            ("env value", with_env_value),
            ("env key", with_env_key),
            ("language id", with_language_id),
            ("marker", with_marker),
            ("install", with_install),
        ] {
            let document = serde_json::json!({ "lsp": { "candidate": preset } });
            let error = registry(document).expect_err(name);
            assert!(error.contains("NUL"), "{name}: {error}");
        }
    }

    #[test]
    fn oversized_collections_and_strings_are_rejected() {
        let long_arg = "x".repeat(MAX_ARG_LEN + 1);
        let document = serde_json::json!({
            "lsp": {
                "candidate": { "cmd": "x", "languages": { "a": "b" }, "args": [long_arg] }
            }
        });
        let error = registry(document).expect_err("long arg");
        assert!(error.contains("args.0"), "{error}");

        let too_many_markers: Vec<String> =
            (0..=MAX_ROOT_MARKERS).map(|i| format!("m{i}")).collect();
        let document = serde_json::json!({
            "lsp": {
                "candidate": {
                    "cmd": "x",
                    "languages": { "a": "b" },
                    "root_markers": too_many_markers
                }
            }
        });
        let error = registry(document).expect_err("too many markers");
        assert!(error.contains("root markers"), "{error}");
    }

    /// Spec "Env values never serialized" + design D8: the catalog projection
    /// carries languages/initializationOptions/install but never env names,
    /// env values, secret references, or the server-side memory budget.
    #[test]
    fn public_projection_never_serializes_env_or_memory_fields() {
        let registry = registry(serde_json::json!({ "lsp": full_preset() })).expect("parses");
        let encoded = serde_json::to_string(&registry.public_list(None)).unwrap();
        assert!(!encoded.contains("CARGO_BUILD_JOBS"), "{encoded}");
        assert!(!encoded.contains("\"2\""), "{encoded}");
        assert!(!encoded.contains("${secret:"), "{encoded}");
        assert!(!encoded.contains("max_memory_mb"), "{encoded}");
        assert!(!encoded.contains("maxMemoryMb"), "{encoded}");
        assert!(!encoded.contains("3072"), "{encoded}");
        // The browser-facing fields are all present and camelCase.
        let entry: serde_json::Value = serde_json::from_str(&encoded).unwrap();
        assert_eq!(entry[0]["id"], "rust-analyzer");
        assert_eq!(entry[0]["name"], "Rust");
        assert_eq!(entry[0]["languages"]["rs"], "rust");
        assert_eq!(entry[0]["initializationOptions"]["checkOnSave"], false);
        assert_eq!(
            entry[0]["install"]["docsUrl"],
            "https://rust-analyzer.github.io/book/installation.html"
        );
        assert!(entry[0]["detected"].is_null());
    }

    /// Spec "Detected server reports its path" / "Missing server reports
    /// null": one batched pass over the registry, abs path or null.
    #[test]
    fn public_list_detects_commands_on_the_supplied_path() {
        let dir = temp_dir("detect");
        let present = dir.join("present-ls");
        #[cfg(unix)]
        write_executable(&present);
        #[cfg(not(unix))]
        std::fs::write(&present, b"x").unwrap();

        let registry = registry(serde_json::json!({
            "lsp": {
                "present": { "name": "Present", "cmd": "present-ls", "languages": { "a": "b" } },
                "absent": { "cmd": "absent-ls", "languages": { "c": "d" } }
            }
        }))
        .expect("parses");

        let path_var = std::env::join_paths([dir.as_path()]).unwrap();
        let entries = registry.public_list(Some(path_var.as_os_str()));
        assert_eq!(entries.len(), 2);
        let entry = entries.iter().find(|entry| entry.id == "present").unwrap();
        assert_eq!(
            entry.detected.as_deref(),
            Some(present.to_string_lossy().as_ref())
        );
        assert!(Path::new(entry.detected.as_ref().unwrap()).is_absolute());
        let absent = entries.iter().find(|entry| entry.id == "absent").unwrap();
        assert!(absent.detected.is_none());
        // No PATH at all: everything is missing, still a complete projection.
        assert!(registry
            .public_list(None)
            .iter()
            .all(|entry| entry.detected.is_none()));

        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Task 1.3 structural test (same spirit as
    /// `repository_config_json_provides_the_dsh_headless_engine`): the
    /// repository config.json carries the ported preset catalog and parses
    /// into the registry the runtime uses. Assertions stay structural —
    /// config.json is per-deployment data — but pin the entries the feature
    /// contract names.
    #[test]
    fn repository_config_json_ports_the_language_server_presets() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("config.json");
        let text = std::fs::read_to_string(&path).expect("config.json readable");
        let registry = LspRegistry::from_config_json(&text).expect("lsp registry parses");
        // The reference terax catalog holds 18 presets while the change text
        // says 17; the data is the source of truth.
        assert!(
            registry.len() >= 17,
            "expected at least 17 presets, got {}",
            registry.len()
        );

        let rust_analyzer = registry
            .get("rust-analyzer")
            .expect("rust-analyzer preset registered");
        assert_eq!(rust_analyzer.cmd, "rust-analyzer");
        assert_eq!(
            rust_analyzer
                .env
                .get("CARGO_BUILD_JOBS")
                .map(String::as_str),
            Some("2")
        );
        assert!(
            rust_analyzer.initialization_options.is_some(),
            "rust-analyzer must keep its slimming initializationOptions"
        );
        assert_eq!(
            rust_analyzer.languages.get("rs").map(String::as_str),
            Some("rust")
        );
        assert_eq!(
            rust_analyzer
                .install
                .as_ref()
                .map(|install| install.command.as_str()),
            Some("rustup component add rust-analyzer")
        );

        let typescript = registry
            .get("typescript")
            .expect("typescript preset registered");
        assert_eq!(
            typescript.languages.get("ts").map(String::as_str),
            Some("typescript")
        );
        assert_eq!(
            typescript.languages.get("tsx").map(String::as_str),
            Some("typescriptreact")
        );

        for (id, preset) in registry.names().map(|id| (id, registry.get(id).unwrap())) {
            assert!(!preset.cmd.trim().is_empty(), "{id}: empty cmd");
            assert!(!preset.languages.is_empty(), "{id}: no languages");
        }

        // No projection leaks secret material or server-side fields.
        let encoded = serde_json::to_string(&registry.public_list(None)).unwrap();
        assert!(!encoded.contains("${secret"), "{encoded}");
        assert!(!encoded.contains("DEEPSEEK"), "{encoded}");
        assert!(!encoded.contains("CARGO_BUILD_JOBS"), "{encoded}");
        assert!(!encoded.contains("max_memory_mb"), "{encoded}");
        assert!(!encoded.contains("maxMemoryMb"), "{encoded}");
    }
}
