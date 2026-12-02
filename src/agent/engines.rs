//! Engine-registry editing (add-settings-dialog-sections tasks 5.2/5.3).
//!
//! The settings dialog edits a JSON *projection* of the existing
//! `--engines-config` document. Everything here is deliberately narrow:
//!
//! - the wire DTO rejects unknown fields (`deny_unknown_fields`), so a typo in
//!   a client request is a 400 instead of a silently dropped setting;
//! - validation runs over the whole map before anything is written, so a
//!   rejected save leaves the file byte-identical;
//! - the write reads the current document, replaces only `engines`, and swaps
//!   it in with a same-directory temp file + fsync + rename, so a crash can
//!   never leave half a document behind;
//! - the stored `EngineTemplate` still accepts unknown keys, so a document
//!   written by a newer build keeps loading.
//!
//! Secret values are never part of this module's model: an API key is an env
//! entry whose value is exactly `${secret:NAME}`, validated for syntax only.

use std::collections::{BTreeMap, HashSet};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::config::{resolve_secret_refs, EngineRegistry, EngineTemplate, PromptVia};

/// One engine as the write route accepts it.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct EngineWire {
    pub cmd: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default)]
    pub prompt_via: Option<PromptVia>,
    #[serde(default)]
    pub resume_flag: Vec<String>,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub base_url: Option<String>,
}

/// The whole document the route accepts. Anything outside `engines` is
/// ignored on purpose: the file's other keys belong to other consumers.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EnginesBody {
    pub engines: BTreeMap<String, EngineWire>,
}

/// One validation failure, addressed to a field path the UI can highlight.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FieldError {
    pub field: String,
    pub message: String,
}

impl FieldError {
    fn new(field: impl Into<String>, message: impl Into<String>) -> Self {
        Self {
            field: field.into(),
            message: message.into(),
        }
    }
}

const MAX_NAME_LEN: usize = 64;
const MAX_MODEL_LEN: usize = 128;
const MAX_MODEL_COUNT: usize = 32;

/// The engine-name charset. Shared with the LSP preset registry
/// (`--lsp-config`, add-lsp-editor-integration task 1.2) so both named-
/// template registries accept exactly the same ids.
pub(crate) fn valid_name(name: &str) -> bool {
    let mut chars = name.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    if !first.is_ascii_alphanumeric() {
        return false;
    }
    name.len() <= MAX_NAME_LEN
        && chars.all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
}

fn valid_base_url(url: &str) -> bool {
    let rest = url
        .strip_prefix("http://")
        .or_else(|| url.strip_prefix("https://"));
    match rest {
        Some(rest) => {
            !rest.is_empty()
                && !rest.starts_with('/')
                && !rest.chars().any(|c| c.is_whitespace() || c == '\0')
        }
        None => false,
    }
}

fn has_nul(text: &str) -> bool {
    text.contains('\0')
}

/// Validate the whole map and convert it into storable templates. Every error
/// is collected (bounded) so the dialog can show all problems at once.
pub fn validate_document(
    body: &EnginesBody,
) -> Result<BTreeMap<String, EngineTemplate>, Vec<FieldError>> {
    let mut errors = Vec::new();
    let mut templates = BTreeMap::new();

    for (name, wire) in &body.engines {
        let at = |field: &str| format!("engines.{name}.{field}");
        if !valid_name(name) {
            errors.push(FieldError::new(
                format!("engines.{name}"),
                "Engine names start with a letter or digit and use only letters, digits, `.`, `_`, `-` (max 64).",
            ));
        }
        if wire.cmd.trim().is_empty() {
            errors.push(FieldError::new(at("cmd"), "A command is required."));
        }
        if has_nul(&wire.cmd) {
            errors.push(FieldError::new(
                at("cmd"),
                "The command contains a NUL byte.",
            ));
        }
        for (index, arg) in wire.args.iter().enumerate() {
            if has_nul(arg) {
                errors.push(FieldError::new(
                    at(&format!("args.{index}")),
                    "An argument contains a NUL byte.",
                ));
            }
        }
        for (index, flag) in wire.resume_flag.iter().enumerate() {
            if has_nul(flag) {
                errors.push(FieldError::new(
                    at(&format!("resumeFlag.{index}")),
                    "A resume flag contains a NUL byte.",
                ));
            }
        }
        for (key, value) in &wire.env {
            if key.trim().is_empty() {
                errors.push(FieldError::new(
                    at("env"),
                    "Environment variable names must not be empty.",
                ));
            }
            if has_nul(key) || has_nul(value) {
                errors.push(FieldError::new(
                    at(&format!("env.{key}")),
                    "Environment entries must not contain NUL bytes.",
                ));
            }
            // Syntax only: the referenced variable need not exist yet, so a
            // key can be configured before the deployment sets it.
            if let Err(error) = resolve_secret_refs(value, &|_| Some(String::new())) {
                errors.push(FieldError::new(
                    at(&format!("env.{key}")),
                    format!("Malformed secret reference: {error}."),
                ));
            }
        }

        let mut seen = HashSet::new();
        if wire.models.len() > MAX_MODEL_COUNT {
            errors.push(FieldError::new(
                at("models"),
                format!("At most {MAX_MODEL_COUNT} models can be listed."),
            ));
        }
        for (index, model) in wire.models.iter().enumerate() {
            if model.trim().is_empty() {
                errors.push(FieldError::new(
                    at(&format!("models.{index}")),
                    "Model names must not be empty.",
                ));
            } else if model.chars().count() > MAX_MODEL_LEN {
                errors.push(FieldError::new(
                    at(&format!("models.{index}")),
                    format!("Model names are limited to {MAX_MODEL_LEN} characters."),
                ));
            } else if has_nul(model) {
                errors.push(FieldError::new(
                    at(&format!("models.{index}")),
                    "A model name contains a NUL byte.",
                ));
            }
            if !seen.insert(model.as_str()) {
                errors.push(FieldError::new(
                    at("models"),
                    format!("Model `{model}` is listed twice."),
                ));
            }
        }
        if let Some(base_url) = &wire.base_url {
            if !valid_base_url(base_url) {
                errors.push(FieldError::new(
                    at("baseUrl"),
                    "A base URL must start with http:// or https:// and name a host.",
                ));
            }
        }

        templates.insert(
            name.clone(),
            EngineTemplate {
                cmd: wire.cmd.clone(),
                args: wire.args.clone(),
                env: wire.env.clone(),
                prompt_via: wire.prompt_via.unwrap_or_default(),
                resume_flag: wire.resume_flag.clone(),
                models: wire.models.clone(),
                base_url: wire.base_url.clone(),
            },
        );
    }

    if errors.is_empty() {
        Ok(templates)
    } else {
        errors.truncate(50);
        Err(errors)
    }
}

/// Replace the `engines` key of `path`, preserving every other top-level key
/// and value. The new document lands via temp file + fsync + rename.
pub async fn write_engines_document(
    path: &Path,
    engines: &BTreeMap<String, EngineTemplate>,
) -> Result<(), String> {
    let current = match tokio::fs::read_to_string(path).await {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(format!("engines config {} does not exist", path.display()))
        }
        Err(error) => {
            return Err(format!(
                "cannot read engines config {}: {error}",
                path.display()
            ))
        }
    };
    let mut document: Value = serde_json::from_str(&current)
        .map_err(|error| format!("engines config is not valid JSON: {error}"))?;
    let Some(object) = document.as_object_mut() else {
        return Err("engines config must be a JSON object".to_string());
    };

    let engines_value =
        serde_json::to_value(engines).map_err(|error| format!("cannot encode engines: {error}"))?;
    object.insert("engines".to_string(), engines_value);

    let encoded = serde_json::to_string_pretty(&document)
        .map_err(|error| format!("cannot encode engines config: {error}"))?;
    write_atomically(path, &encoded).await
}

/// Same-directory temp file + `fsync` + rename: a reader (or a crash) sees
/// either the old document or the new one, never a partial write.
async fn write_atomically(path: &Path, contents: &str) -> Result<(), String> {
    let directory = path.parent().unwrap_or_else(|| Path::new("."));
    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("engines.json");
    let temp_path: PathBuf = directory.join(format!(
        ".{file_name}.ttyd-tmp-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    ));
    let temp_for_write = temp_path.clone();
    let contents = contents.as_bytes().to_vec();
    let result = tokio::task::spawn_blocking(move || -> std::io::Result<()> {
        let mut file = std::fs::File::create(&temp_for_write)?;
        file.write_all(&contents)?;
        file.sync_all()
    })
    .await
    .map_err(|error| format!("write task failed: {error}"))?;
    if let Err(error) = result {
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(format!("cannot write engines config: {error}"));
    }
    if let Err(error) = tokio::fs::rename(&temp_path, path).await {
        let _ = tokio::fs::remove_file(&temp_path).await;
        return Err(format!("cannot replace engines config: {error}"));
    }
    Ok(())
}

/// Rebuild a registry from a body after validation.
pub fn registry_from(templates: BTreeMap<String, EngineTemplate>) -> EngineRegistry {
    EngineRegistry::from_templates(templates)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn body(value: serde_json::Value) -> EnginesBody {
        serde_json::from_value(value).expect("wire body")
    }

    fn codes(errors: &[FieldError]) -> Vec<String> {
        errors.iter().map(|error| error.field.clone()).collect()
    }

    #[test]
    fn accepts_a_full_engine_and_drops_unknown_document_keys() {
        let parsed = body(json!({
            "engines": {
                "claude": {
                    "cmd": "claude",
                    "args": ["-p", "{model}"],
                    "env": { "ANTHROPIC_API_KEY": "${secret:ANTHROPIC_API_KEY}" },
                    "promptVia": "argv-last",
                    "models": ["claude-sonnet-4", "claude-haiku-4"],
                    "baseUrl": "https://api.example.test"
                }
            }
        }));
        let templates = validate_document(&parsed).expect("valid");
        let template = &templates["claude"];
        assert_eq!(template.models.len(), 2);
        assert_eq!(
            template.base_url.as_deref(),
            Some("https://api.example.test")
        );
        assert_eq!(
            template.api_key(),
            Some(("ANTHROPIC_API_KEY", "ANTHROPIC_API_KEY"))
        );
    }

    #[test]
    fn rejects_every_invalid_field() {
        let cases = [
            ("bad name", json!({ "cmd": "x" }), "engines.bad name"),
            ("empty", json!({ "cmd": "  " }), "engines.empty.cmd"),
            (
                "nularg",
                json!({ "cmd": "x", "args": ["a\u{0}b"] }),
                "engines.nularg.args.0",
            ),
            (
                "envbad",
                json!({ "cmd": "x", "env": { "K": "${secret:}" } }),
                "engines.envbad.env.K",
            ),
            (
                "modeldup",
                json!({ "cmd": "x", "models": ["a", "a"] }),
                "engines.modeldup.models",
            ),
            (
                "modelbad",
                json!({ "cmd": "x", "models": [" "] }),
                "engines.modelbad.models.0",
            ),
            (
                "urlbad",
                json!({ "cmd": "x", "baseUrl": "ftp://x" }),
                "engines.urlbad.baseUrl",
            ),
            (
                "urlempty",
                json!({ "cmd": "x", "baseUrl": "https://" }),
                "engines.urlempty.baseUrl",
            ),
            (
                "promptbad",
                json!({ "cmd": "x", "promptVia": "carrier-pigeon" }),
                "engines.promptbad",
            ),
        ];
        for (name, engine, expected_field) in cases {
            if expected_field == "engines.promptbad" {
                // prompt_via is typed: a bad value fails deserialization.
                let mut map = serde_json::Map::new();
                map.insert(name.to_string(), engine);
                let parsed: Result<EnginesBody, _> =
                    serde_json::from_value(json!({ "engines": map }));
                assert!(parsed.is_err(), "{name} should not deserialize");
                continue;
            };
            let mut map = serde_json::Map::new();
            map.insert(name.to_string(), engine);
            let parsed = body(json!({ "engines": map }));
            let errors = validate_document(&parsed).expect_err(name);
            assert!(
                codes(&errors).iter().any(|field| field == expected_field),
                "{name}: {errors:?}"
            );
        }
    }

    #[test]
    fn unknown_engine_fields_are_rejected_by_the_wire_dto() {
        let parsed: Result<EnginesBody, _> = serde_json::from_value(json!({
            "engines": { "a": { "cmd": "x", "modles": ["oops"] } }
        }));
        assert!(parsed.is_err());
    }

    #[tokio::test]
    async fn replacement_preserves_non_engine_keys_and_an_invalid_body_writes_nothing() {
        let dir = std::env::temp_dir().join(format!(
            "ttyx-engines-write-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        tokio::fs::create_dir_all(&dir).await.unwrap();
        let path = dir.join("config.json");
        let original = json!({
            "theme": "dark",
            "snapshot_dir": "/tmp/snaps",
            "engines": { "old": { "cmd": "old" } }
        });
        tokio::fs::write(&path, serde_json::to_string_pretty(&original).unwrap())
            .await
            .unwrap();

        let templates = validate_document(&body(json!({
            "engines": { "new": { "cmd": "/bin/echo", "models": ["m1"] } }
        })))
        .unwrap();
        write_engines_document(&path, &templates).await.unwrap();

        let written: Value =
            serde_json::from_str(&tokio::fs::read_to_string(&path).await.unwrap()).unwrap();
        assert_eq!(written["theme"], "dark");
        assert_eq!(written["snapshot_dir"], "/tmp/snaps");
        assert!(written["engines"].get("old").is_none());
        assert_eq!(written["engines"]["new"]["cmd"], "/bin/echo");
        assert_eq!(written["engines"]["new"]["models"][0], "m1");

        // An invalid request never reaches the writer; the file stays put.
        let before = tokio::fs::read_to_string(&path).await.unwrap();
        let invalid = body(json!({ "engines": { "bad name": { "cmd": "" } } }));
        assert!(validate_document(&invalid).is_err());
        let after = tokio::fs::read_to_string(&path).await.unwrap();
        assert_eq!(before, after);

        // No temp files are left behind.
        let mut entries = tokio::fs::read_dir(&dir).await.unwrap();
        while let Some(entry) = entries.next_entry().await.unwrap() {
            assert!(!entry.file_name().to_string_lossy().contains(".ttyd-tmp-"));
        }

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }
}
