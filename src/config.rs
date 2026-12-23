use clap::Parser;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

#[derive(Parser, Debug, Clone)]
#[command(name = "rustty", about = "Share terminal over the web")]
pub struct Config {
    /// Port to listen on (0 = random)
    #[arg(short, long, default_value_t = 7681)]
    pub port: u16,

    /// Network interface (host) to bind, or a UNIX socket path. Unset binds
    /// every interface; the desktop shell pins `127.0.0.1`.
    #[arg(short, long)]
    pub interface: Option<String>,

    /// Basic auth credential (username:password)
    #[arg(short, long)]
    pub credential: Option<String>,

    /// HTTP header name for auth proxy
    #[arg(short = 'H', long)]
    pub auth_header: Option<String>,

    /// Signal to send to child on exit (default: SIGHUP = 1)
    #[arg(short, long, default_value_t = 1)]
    pub signal: i32,

    /// Working directory for child
    #[arg(short = 'w', long)]
    pub cwd: Option<String>,

    /// Allow URL args (arg=foo&arg=bar)
    #[arg(short = 'a', long)]
    pub url_arg: bool,

    /// Allow clients to write to TTY
    #[arg(short = 'W', long)]
    pub writable: bool,

    /// Terminal type (default: xterm-256color)
    #[arg(short = 'T', long, default_value = "xterm-256color")]
    pub terminal_type: String,

    /// Client options as key=value pairs
    #[arg(short = 't', long = "client-option")]
    pub client_options: Vec<String>,

    /// Reject requests from different origins — WebSocket upgrades and
    /// state-changing file/git API requests (CSRF protection).
    #[arg(short = 'O', long)]
    pub check_origin: bool,

    /// Home directory used for user-level skill discovery (default: `$HOME`).
    /// Not a CLI flag: tests pin it so they never read the real home.
    #[arg(skip)]
    pub agent_home: Option<PathBuf>,

    /// Directory list used to find external editors (default: the server's
    /// `PATH`). Not a CLI flag: it exists so tests can pin editor lookup
    /// without mutating the process-global environment.
    #[arg(skip)]
    pub editor_path: Option<std::ffi::OsString>,

    /// Maximum concurrent clients (0 = unlimited)
    #[arg(short = 'm', long, default_value_t = 0)]
    pub max_clients: usize,

    /// Accept only one client then exit
    #[arg(short = 'o', long)]
    pub once: bool,

    /// Exit when all clients disconnect
    #[arg(short = 'q', long)]
    pub exit_no_conn: bool,

    /// Max scrollback lines per session
    #[arg(short = 'R', long, default_value_t = 1000)]
    pub scrollback_lines: usize,

    /// Static files directory
    #[arg(short = 'D', long)]
    pub static_dir: Option<String>,

    /// Custom index.html path (default: `index.html` or `index.htm` inside
    /// `--static-dir`)
    #[arg(short = 'I', long)]
    pub index: Option<String>,

    /// Root directory exposed through the workspace file API (default: `$HOME`).
    /// It is also the default project: the workspace a client works in when
    /// it names no project of its own.
    #[arg(long)]
    pub file_root: Option<PathBuf>,

    /// Directory under which client-registered project roots may live
    /// (default: `/`). Narrow it to confine the projects a client can add;
    /// a registered path that resolves outside it is refused.
    #[arg(long)]
    pub projects_parent: Option<PathBuf>,

    /// Ignore file whose lines are glob patterns pruned from file-watch
    /// events (one pattern per line; blank lines and `#` comments are
    /// skipped). Same syntax as the built-in prune list: `*`, `?`, `[abc]`,
    /// trailing `/` for directories, multi-segment patterns match anywhere.
    /// Default: `$HOME/.rustty_ignore` (an absent default file is skipped;
    /// an explicit flag naming an unreadable file fails startup).
    #[arg(long)]
    pub ignore_pattern: Option<PathBuf>,

    /// Maximum UTF-8 text file size in bytes
    #[arg(long, default_value_t = 2 * 1024 * 1024)]
    pub file_text_limit: u64,

    /// Maximum upload size in bytes
    #[arg(long, default_value_t = 100 * 1024 * 1024)]
    pub file_upload_limit: u64,

    /// Base path for reverse proxy (e.g. /mounted/here)
    #[arg(short = 'b', long, default_value = "")]
    pub base_path: String,

    /// Desktop mode: allow the Tauri asset origin (`tauri://localhost`) to
    /// call this server cross-origin. The desktop shell also binds loopback.
    #[arg(long)]
    pub desktop: bool,

    /// Idle heartbeat interval in seconds, sent by the client while a
    /// connection is silent both ways (0 disables)
    #[arg(short = 'P', long, default_value_t = 5)]
    pub ping_interval: u64,

    /// Enable TLS
    #[arg(short = 'S', long)]
    pub ssl: bool,

    /// TLS certificate file
    #[arg(short = 'C', long)]
    pub ssl_cert: Option<String>,

    /// TLS key file
    #[arg(short = 'K', long)]
    pub ssl_key: Option<String>,

    /// Log level (0-7)
    #[arg(short = 'd', long, default_value_t = 3)]
    pub debug: u8,

    /// Log level filter and optional log file path.
    /// Examples: --log=debug, --log=info:/var/log/rustty.log, --log=/var/log/rustty.log
    #[arg(long)]
    pub log: Option<String>,

    /// Directory where session HTML snapshots are stored
    /// (default: <platform data dir>/rustty/snapshots)
    #[arg(long)]
    pub snapshot_dir: Option<PathBuf>,

    /// JSON configuration file whose optional `engines` object provides the
    /// agent-run engine registry (e.g. the repository's config.json).
    /// Absent flag = empty registry; the agent-run endpoints stay available
    /// and simply reject every engine name.
    #[arg(long)]
    pub engines_config: Option<PathBuf>,

    /// JSON configuration file whose optional `lsp` object provides the
    /// language-server preset registry (e.g. the repository's config.json).
    /// Absent flag = empty registry; the LSP routes stay mounted and simply
    /// reject every preset id.
    #[arg(long)]
    pub lsp_config: Option<PathBuf>,

    /// Directory list used to detect language servers for the catalog
    /// (default: the server's `PATH`). Not a CLI flag: it exists so tests can
    /// pin detection without mutating the process-global environment,
    /// mirroring `editor_path`.
    #[arg(skip)]
    pub lsp_detect_path: Option<std::ffi::OsString>,

    /// Directory for append-only agent-run stdout logs
    /// (default: <platform data dir>/rustty/agent-runs)
    #[arg(long)]
    pub agent_log_dir: Option<PathBuf>,

    /// Directory holding the generated appearance catalog (themes.json,
    /// icon-themes.json, icons/). Default: a `catalog` directory beside the
    /// server executable. Packaged desktop builds pass their bundled
    /// resource path explicitly. A missing or invalid catalog never blocks
    /// the server; the appearance routes then answer
    /// 503 `theme_catalog_unavailable`.
    #[arg(long)]
    pub themes_dir: Option<PathBuf>,

    /// Local VS Code package directory or launcher file (disabled when unset).
    /// At runtime, unset defaults to the parent of `--static-dir`, i.e. `static_dir/..`.
    #[arg(long)]
    pub vscode_server: Option<PathBuf>,

    /// Host Node executable (default: node on PATH).
    #[arg(long)]
    pub vscode_node: Option<PathBuf>,

    /// VS Code extensions directory (default: <platform data dir>/rustty/extensions).
    #[arg(long)]
    pub vscode_extensions_dir: Option<PathBuf>,

    /// VS Code user data directory (default: <platform data dir>/rustty/data).
    #[arg(long)]
    pub vscode_user_data_dir: Option<PathBuf>,

    /// Directory of local VSIX archives to install
    /// (default: <platform data dir>/rustty/vsix).
    #[arg(long)]
    pub vscode_vsix_dir: Option<PathBuf>,

    /// Loopback VS Code server port (0 = random).
    #[arg(long, default_value_t = 0)]
    pub vscode_server_port: u16,

    /// Loopback port for rustty's language relay inside the VS Code server
    /// (0 = random).
    #[arg(long, default_value_t = 0)]
    pub vscode_lsp_port: u16,

    /// Host VS Code extensions in ttyx's own browser extension host. Off
    /// unless set, so no extension-host session starts and no extension
    /// resource is served.
    #[arg(long)]
    pub browser_extension_host: bool,

    /// Extension registry the gallery reads (default: Open VSX).
    #[arg(long, default_value = DEFAULT_GALLERY_URL, value_parser = gallery_url)]
    pub vscode_gallery_url: String,

    /// Command and arguments to run
    #[arg(last = true, required = false)]
    pub command: Vec<String>,
}

impl Config {
    /// Apply defaults that depend on the process environment.
    pub fn apply_runtime_defaults(&mut self) {
        if self.file_root.is_none() {
            self.file_root = Some(default_file_root());
        }
        if self.projects_parent.is_none() {
            self.projects_parent = Some(default_projects_parent());
        }
        if self.vscode_server.is_none() {
            if let Some(static_dir) = self.static_dir.as_ref() {
                self.vscode_server = Path::new(static_dir).parent().map(Path::to_path_buf);
            }
        }
    }

    /// Endpoints derived from base_path
    pub fn ws_path(&self) -> String {
        format!("{}/ws", self.base_path.trim_end_matches('/'))
    }

    pub fn index_path(&self) -> String {
        let base = self.base_path.trim_end_matches('/');
        if base.is_empty() {
            "/".to_string()
        } else {
            format!("{}/", base)
        }
    }

    pub fn token_path(&self) -> String {
        format!("{}/token", self.base_path.trim_end_matches('/'))
    }

    /// Index documents to serve at the app root, in lookup order: the explicit
    /// `--index` file when given, otherwise `index.html` and then `index.htm`
    /// under `--static-dir`. Empty when neither flag is set (the built-in
    /// index applies).
    pub fn index_candidates(&self) -> Vec<PathBuf> {
        if let Some(index) = self.index.as_ref() {
            return vec![PathBuf::from(index)];
        }
        match self.static_dir.as_ref() {
            Some(dir) => vec![
                Path::new(dir).join("index.html"),
                Path::new(dir).join("index.htm"),
            ],
            None => Vec::new(),
        }
    }

    /// Build the client preferences JSON blob from --client-option flags
    pub fn prefs_json(&self) -> String {
        let mut map = serde_json::Map::new();
        for opt in &self.client_options {
            if let Some((k, v)) = opt.split_once('=') {
                let val = serde_json::from_str(v)
                    .unwrap_or_else(|_| serde_json::Value::String(v.to_string()));
                map.insert(k.to_string(), val);
            }
        }
        serde_json::to_string(&serde_json::Value::Object(map)).unwrap_or_else(|_| "{}".to_string())
    }

    /// Base64-encode the credential for Basic auth comparison
    pub fn encoded_credential(&self) -> Option<String> {
        use base64::{engine::general_purpose::STANDARD, Engine};
        self.credential
            .as_ref()
            .map(|c| STANDARD.encode(c.as_bytes()))
    }

    /// The configured ignore pattern file, or `$HOME/.rustty_ignore` when the
    /// flag was not given.
    pub fn ignore_pattern(&self) -> PathBuf {
        self.ignore_pattern
            .clone()
            .unwrap_or_else(default_ignore_pattern)
    }

    /// The configured snapshot directory, or the platform default when the
    /// flag was not given.
    pub fn snapshot_dir(&self) -> PathBuf {
        self.snapshot_dir
            .clone()
            .unwrap_or_else(default_snapshot_dir)
    }

    /// The configured agent-run log directory, or the platform default when
    /// the flag was not given.
    pub fn agent_log_dir(&self) -> PathBuf {
        self.agent_log_dir
            .clone()
            .unwrap_or_else(default_agent_log_dir)
    }

    /// The configured appearance catalog directory, or the default when the
    /// flag was not given: a `catalog` directory beside the current
    /// executable (design D7). `None` only when the executable's own path
    /// cannot be determined.
    pub fn themes_dir(&self) -> Option<PathBuf> {
        self.themes_dir.clone().or_else(default_themes_dir)
    }

    pub fn vscode_node(&self) -> PathBuf {
        self.vscode_node
            .clone()
            .unwrap_or_else(|| PathBuf::from("node"))
    }

    pub fn vscode_extensions_dir(&self) -> PathBuf {
        self.vscode_extensions_dir
            .clone()
            .unwrap_or_else(|| default_vscode_dir("extensions"))
    }

    pub fn vscode_user_data_dir(&self) -> PathBuf {
        self.vscode_user_data_dir
            .clone()
            .unwrap_or_else(|| default_vscode_dir("data"))
    }

    pub fn vscode_vsix_dir(&self) -> PathBuf {
        self.vscode_vsix_dir
            .clone()
            .unwrap_or_else(|| default_vscode_dir("vsix"))
    }

    pub fn vscode_launcher(&self) -> Result<Option<PathBuf>, String> {
        let Some(path) = &self.vscode_server else {
            return Ok(None);
        };
        let path = if path.is_dir() {
            let packaged = path.join("server").join("server.mjs");
            if packaged.is_file() {
                packaged
            } else {
                path.join("vscode").join("server.mjs")
            }
        } else {
            path.clone()
        };
        if path
            .file_name()
            .is_some_and(|name| name == "server-main.js")
        {
            return Err(
                "server-main.js is a loader, not a launcher; use the package's server.mjs".into(),
            );
        }
        if !path.is_file() {
            return Err(format!(
                "VS Code launcher is not a regular file: {}",
                path.display()
            ));
        }
        std::fs::canonicalize(&path)
            .map(Some)
            .map_err(|e| format!("cannot resolve VS Code launcher: {e}"))
    }

    /// Load the agent engine registry named by `--engines-config`. No flag =
    /// empty registry (the agent-run endpoints stay mounted and reject every
    /// engine name); a flag naming an unreadable or invalid file fails fast
    /// so a misconfigured deployment never silently loses its engines.
    pub async fn load_engines(&self) -> anyhow::Result<EngineRegistry> {
        let Some(path) = self.engines_config.as_ref() else {
            return Ok(EngineRegistry::default());
        };
        let text = tokio::fs::read_to_string(path)
            .await
            .map_err(|e| anyhow::anyhow!("cannot read engines config {}: {e}", path.display()))?;
        EngineRegistry::from_config_json(&text)
            .map_err(|e| anyhow::anyhow!("invalid engines config {}: {e}", path.display()))
    }

    /// Load the language-server preset registry named by `--lsp-config`. No
    /// flag = empty registry (the LSP catalog stays mounted and empty, every
    /// spawn is rejected); a flag naming an unreadable or invalid file fails
    /// fast so a misconfigured deployment never silently loses its servers.
    pub async fn load_lsp(&self) -> anyhow::Result<crate::lsp::LspRegistry> {
        let Some(path) = self.lsp_config.as_ref() else {
            return Ok(crate::lsp::LspRegistry::default());
        };
        let text = tokio::fs::read_to_string(path)
            .await
            .map_err(|e| anyhow::anyhow!("cannot read lsp config {}: {e}", path.display()))?;
        crate::lsp::LspRegistry::from_config_json(&text)
            .map_err(|e| anyhow::anyhow!("invalid lsp config {}: {e}", path.display()))
    }
}

// ---------------------------------------------------------------------------
// Agent engine registry (add-agent-notebook-mvp task 6.1, design D4)
//
// Engines exist ONLY as named server-side templates: clients select one by
// name and never see or send argv. Secret values (`${secret:NAME}` env
// references) are resolved from the server process environment at spawn time
// and never appear in any serialized API response — public views carry env
// variable *names* at most.
// ---------------------------------------------------------------------------

/// How a run's prompt is delivered to the engine child process.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
pub enum PromptVia {
    /// Prompt bytes are written verbatim to the child's stdin, which is then
    /// closed so the engine observes EOF.
    #[default]
    #[serde(rename = "stdin")]
    Stdin,
    /// The prompt is appended as the final argv element (after any resume
    /// flag), and stdin is closed immediately.
    #[serde(rename = "argv-last")]
    ArgvLast,
}

/// One named engine spawn template. Kept deliberately dumb data: the server
/// stays JSON-oblivious about what an engine emits (design D3/D4).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EngineTemplate {
    /// Executable name or path (PATH lookup applies).
    pub cmd: String,
    /// Fixed arguments following the command.
    #[serde(default)]
    pub args: Vec<String>,
    /// Extra environment for the child. Values may embed `${secret:NAME}`
    /// references, resolved from the server environment at spawn time only.
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    /// Prompt delivery channel (default: stdin).
    #[serde(default)]
    pub prompt_via: PromptVia,
    /// Arguments appended when a run carries a sessionId; `{sessionId}`
    /// occurrences are replaced with the run's session identifier.
    #[serde(default)]
    pub resume_flag: Vec<String>,
    /// Models this engine accepts. Empty = the engine takes no model and a
    /// `{model}` token cannot resolve.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub models: Vec<String>,
    /// API base URL injected through a `{baseUrl}` token.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub base_url: Option<String>,
}

/// Failure while turning a template into a concrete spawn plan.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PlanError {
    /// The requested model is not in the template's list.
    UnknownModel(String),
    /// A `{model}` token has nothing to resolve to.
    MissingModel,
    /// A `{baseUrl}` token has nothing to resolve to.
    MissingBaseUrl,
    /// A `${secret:NAME}` reference could not be resolved.
    Secret(SecretError),
}

impl std::fmt::Display for PlanError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            PlanError::UnknownModel(model) => {
                write!(f, "model `{model}` is not offered by this engine")
            }
            PlanError::MissingModel => {
                write!(f, "the engine uses `{{model}}` but provides no models")
            }
            PlanError::MissingBaseUrl => {
                write!(f, "the engine uses `{{baseUrl}}` but has no base URL")
            }
            PlanError::Secret(error) => write!(f, "{error}"),
        }
    }
}

/// A concrete command line plus child environment, with every injection point
/// resolved. Never serialized: `env` may hold secret values.
#[derive(Debug, Clone)]
pub struct SpawnPlan {
    pub argv: Vec<String>,
    pub env: BTreeMap<String, String>,
    /// The model the plan resolved (for logging only).
    pub model: Option<String>,
}

impl EngineTemplate {
    /// The entry that carries this engine's API key: the first `env` value of
    /// the exact form `${secret:NAME}`, returned as `(entry key, secret name)`.
    pub fn api_key(&self) -> Option<(&str, &str)> {
        self.env.iter().find_map(|(key, value)| {
            let name = value
                .strip_prefix("${secret:")
                .and_then(|rest| rest.strip_suffix('}'))?;
            if name.is_empty() || name.contains('}') || name.contains('{') {
                return None;
            }
            Some((key.as_str(), name))
        })
    }

    /// Resolve the model for one run: a requested model must be offered by
    /// the template; otherwise the first listed model is the default.
    pub fn resolve_model<'a>(
        &'a self,
        requested: Option<&'a str>,
    ) -> Result<Option<&'a str>, PlanError> {
        match requested {
            Some(model) => {
                if self.models.iter().any(|offered| offered == model) {
                    Ok(Some(model))
                } else {
                    Err(PlanError::UnknownModel(model.to_string()))
                }
            }
            None => Ok(self.models.first().map(String::as_str)),
        }
    }

    /// One-pass `{model}` / `{baseUrl}` substitution. A template without the
    /// tokens comes back byte-identical; inserted values are never rescanned.
    fn substitute(&self, text: &str, model: Option<&str>, base_url: Option<&str>) -> String {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        while let Some(index) = rest.find('{') {
            out.push_str(&rest[..index]);
            let tail = &rest[index..];
            if let Some(after) = tail.strip_prefix("{model}") {
                out.push_str(model.unwrap_or("{model}"));
                rest = after;
            } else if let Some(after) = tail.strip_prefix("{baseUrl}") {
                out.push_str(base_url.unwrap_or("{baseUrl}"));
                rest = after;
            } else {
                out.push('{');
                rest = &tail[1..];
            }
        }
        out.push_str(rest);
        out
    }

    /// Whether `text` mentions an injection token.
    fn uses(text: &str, token: &str) -> bool {
        text.contains(token)
    }

    /// Build the argv (cmd + args + resume flag + optional prompt) with
    /// `{model}` / `{baseUrl}` substituted.
    pub fn build_plan_argv(
        &self,
        session_id: Option<&str>,
        prompt: &str,
        model: Option<&str>,
    ) -> Vec<String> {
        let base_url = self.base_url.as_deref();
        let resume_args = self.resume_args(session_id);
        let mut argv = Vec::with_capacity(self.args.len() + resume_args.len() + 2);
        argv.push(self.substitute(&self.cmd, model, base_url));
        argv.extend(
            self.args
                .iter()
                .map(|arg| self.substitute(arg, model, base_url)),
        );
        argv.extend(
            resume_args
                .iter()
                .map(|arg| self.substitute(arg, model, base_url)),
        );
        if self.prompt_via == PromptVia::ArgvLast {
            argv.push(prompt.to_string());
        }
        argv
    }

    /// The whole spawn plan: model resolution, token checks, substitution,
    /// then `${secret:NAME}` resolution (so an inserted model or URL can
    /// never be mistaken for a secret reference).
    pub fn build_plan(
        &self,
        session_id: Option<&str>,
        prompt: &str,
        requested_model: Option<&str>,
        lookup: &dyn Fn(&str) -> Option<String>,
    ) -> Result<SpawnPlan, PlanError> {
        let model = self.resolve_model(requested_model)?;
        let mentions_model = std::iter::once(self.cmd.as_str())
            .chain(self.args.iter().map(String::as_str))
            .chain(self.resume_flag.iter().map(String::as_str))
            .chain(self.env.values().map(String::as_str))
            .any(|text| Self::uses(text, "{model}"));
        if mentions_model && model.is_none() {
            return Err(PlanError::MissingModel);
        }
        let mentions_base_url = std::iter::once(self.cmd.as_str())
            .chain(self.args.iter().map(String::as_str))
            .chain(self.resume_flag.iter().map(String::as_str))
            .chain(self.env.values().map(String::as_str))
            .any(|text| Self::uses(text, "{baseUrl}"));
        if mentions_base_url && self.base_url.is_none() {
            return Err(PlanError::MissingBaseUrl);
        }

        let argv = self.build_plan_argv(session_id, prompt, model);
        let env = self
            .env
            .iter()
            .map(|(key, value)| {
                let substituted = self.substitute(value, model, self.base_url.as_deref());
                Ok((
                    key.clone(),
                    resolve_secret_refs(&substituted, lookup).map_err(PlanError::Secret)?,
                ))
            })
            .collect::<Result<BTreeMap<_, _>, PlanError>>()?;
        Ok(SpawnPlan {
            argv,
            env,
            model: model.map(str::to_string),
        })
    }
}

/// Failure modes of `${secret:...}` resolution. Deliberately carries only
/// reference NAMES, never values.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SecretError {
    /// The referenced environment variable is not set for the server.
    Missing(String),
    /// A `${secret:...}` occurrence is syntactically invalid.
    Malformed(String),
}

impl std::fmt::Display for SecretError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            SecretError::Missing(name) => {
                write!(f, "secret `{name}` is not set in the server environment")
            }
            SecretError::Malformed(reference) => {
                write!(f, "malformed secret reference in `{reference}`")
            }
        }
    }
}

/// Replace every `${secret:NAME}` occurrence in `value` through `lookup`.
/// NAME must match `[A-Za-z_][A-Za-z0-9_]*`; an unterminated or empty
/// reference is malformed rather than passed through literally, so a typo
/// can never leak template syntax into a child environment.
pub fn resolve_secret_refs(
    value: &str,
    lookup: &dyn Fn(&str) -> Option<String>,
) -> Result<String, SecretError> {
    const MARKER: &str = "${secret:";
    let mut resolved = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(start) = rest.find(MARKER) {
        resolved.push_str(&rest[..start]);
        let tail = &rest[start + MARKER.len()..];
        let end = tail
            .find('}')
            .ok_or_else(|| SecretError::Malformed(value.to_string()))?;
        let name = &tail[..end];
        let valid_name = !name.is_empty()
            && name.bytes().enumerate().all(|(index, byte)| {
                if index == 0 {
                    byte.is_ascii_alphabetic() || byte == b'_'
                } else {
                    byte.is_ascii_alphanumeric() || byte == b'_'
                }
            });
        if !valid_name {
            return Err(SecretError::Malformed(value.to_string()));
        }
        let secret = lookup(name).ok_or_else(|| SecretError::Missing(name.to_string()))?;
        resolved.push_str(&secret);
        rest = &tail[end + 1..];
    }
    resolved.push_str(rest);
    Ok(resolved)
}

impl EngineTemplate {
    /// Environment to inject into the child: every value run through
    /// `${secret:NAME}` resolution. The result is spawn-only data — it must
    /// never be serialized toward a client.
    pub fn resolved_env(
        &self,
        lookup: &dyn Fn(&str) -> Option<String>,
    ) -> Result<BTreeMap<String, String>, SecretError> {
        self.env
            .iter()
            .map(|(name, value)| Ok((name.clone(), resolve_secret_refs(value, lookup)?)))
            .collect()
    }

    /// Resume-flag arguments with `{sessionId}` replaced, or an empty vec
    /// when the run carries no session identifier.
    pub fn resume_args(&self, session_id: Option<&str>) -> Vec<String> {
        match session_id {
            Some(id) => self
                .resume_flag
                .iter()
                .map(|arg| arg.replace("{sessionId}", id))
                .collect(),
            None => Vec::new(),
        }
    }

    /// Full command line: cmd, template args, resume flag (when a session id
    /// is present), and — for the argv-last channel only — the prompt as the
    /// final element. argv[0] is always the command itself.
    pub fn build_argv(&self, session_id: Option<&str>, prompt: &str) -> Vec<String> {
        let mut argv = Vec::with_capacity(self.args.len() + self.resume_flag.len() + 2);
        argv.push(self.cmd.clone());
        argv.extend(self.args.iter().cloned());
        argv.extend(self.resume_args(session_id));
        if self.prompt_via == PromptVia::ArgvLast {
            argv.push(prompt.to_string());
        }
        argv
    }

    /// Client-safe view: names and non-secret template fields only, never an
    /// env value (resolved or reference form).
    pub fn public_info(&self, name: &str, is_set: &dyn Fn(&str) -> bool) -> EnginePublicInfo {
        let api_key = self.api_key();
        EnginePublicInfo {
            name: name.to_string(),
            cmd: self.cmd.clone(),
            args: self.args.clone(),
            prompt_via: self.prompt_via,
            resume_flag: self.resume_flag.clone(),
            env_names: self.env.keys().cloned().collect(),
            env_set: self
                .env
                .keys()
                .map(|key| (key.clone(), is_set(key)))
                .collect(),
            models: self.models.clone(),
            base_url: self.base_url.clone(),
            api_key_env: api_key.map(|(key, _)| key.to_string()),
            api_key_set: api_key.map(|(_, secret)| is_set(secret)).unwrap_or(false),
        }
    }
}

/// The serializable engine listing entry (spec: "engine names and non-secret
/// template fields but never a secret value").
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EnginePublicInfo {
    pub name: String,
    pub cmd: String,
    pub args: Vec<String>,
    pub prompt_via: PromptVia,
    pub resume_flag: Vec<String>,
    /// Names of environment variables the server injects. Values never leave
    /// the server.
    pub env_names: Vec<String>,
    /// Whether each injected variable is present in the server environment.
    pub env_set: BTreeMap<String, bool>,
    /// Models the engine offers (first = default).
    pub models: Vec<String>,
    pub base_url: Option<String>,
    /// The environment entry that carries the API key, and whether the
    /// referenced server variable is set. Never the key itself.
    pub api_key_env: Option<String>,
    pub api_key_set: bool,
}

/// The named-template allowlist. Absent `engines` section = empty registry
/// (design Migration Plan), which keeps every endpoint mounted while
/// rejecting all run creation.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct EngineRegistry {
    engines: BTreeMap<String, EngineTemplate>,
}

impl EngineRegistry {
    /// Parse a JSON configuration document (e.g. the repository config.json)
    /// and keep its optional `engines` object. `null`/absent = empty.
    pub fn from_config_json(text: &str) -> Result<Self, String> {
        let document: serde_json::Value =
            serde_json::from_str(text).map_err(|e| format!("invalid JSON: {e}"))?;
        Self::from_config_value(&document)
    }

    /// `from_config_json` for an already-parsed document.
    pub fn from_config_value(document: &serde_json::Value) -> Result<Self, String> {
        match document.get("engines") {
            None | Some(serde_json::Value::Null) => Ok(Self::default()),
            Some(value) => {
                let engines: BTreeMap<String, EngineTemplate> =
                    serde_json::from_value(value.clone())
                        .map_err(|e| format!("invalid `engines` map: {e}"))?;
                for (name, template) in &engines {
                    if name.trim().is_empty() {
                        return Err("engine name must not be empty".to_string());
                    }
                    if template.cmd.trim().is_empty() {
                        return Err(format!("engine `{name}`: cmd must not be empty"));
                    }
                }
                Ok(Self { engines })
            }
        }
    }

    /// Load a registry from a JSON configuration file on disk.
    pub async fn load(path: &Path) -> Result<Self, String> {
        let text = tokio::fs::read_to_string(path)
            .await
            .map_err(|e| format!("cannot read {}: {e}", path.display()))?;
        Self::from_config_json(&text)
    }

    /// The template registered under `name`; `None` = unknown engine, which
    /// run creation must reject without spawning anything.
    pub fn get(&self, name: &str) -> Option<&EngineTemplate> {
        self.engines.get(name)
    }

    pub fn is_empty(&self) -> bool {
        self.engines.is_empty()
    }

    pub fn len(&self) -> usize {
        self.engines.len()
    }

    pub fn names(&self) -> impl Iterator<Item = &str> {
        self.engines.keys().map(String::as_str)
    }

    /// Client-safe listing, sorted by engine name.
    pub fn public_list(&self) -> Vec<EnginePublicInfo> {
        self.public_list_with(&|name| std::env::var(name).map(|v| !v.is_empty()).unwrap_or(false))
    }

    /// Client-safe listing with an injected "is this variable set" probe, so
    /// tests can describe a server environment without touching theirs.
    pub fn public_list_with(&self, is_set: &dyn Fn(&str) -> bool) -> Vec<EnginePublicInfo> {
        self.engines
            .iter()
            .map(|(name, template)| template.public_info(name, is_set))
            .collect()
    }

    /// The registry's templates, for the write path.
    pub fn templates(&self) -> &BTreeMap<String, EngineTemplate> {
        &self.engines
    }

    /// Build a registry from already-validated templates.
    pub fn from_templates(engines: BTreeMap<String, EngineTemplate>) -> Self {
        Self { engines }
    }
}

/// Default root exposed by the workspace file API.
pub fn default_file_root() -> PathBuf {
    default_file_root_from(std::env::var_os("HOME"))
}

fn default_file_root_from(home: Option<std::ffi::OsString>) -> PathBuf {
    home.map(PathBuf::from)
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_else(std::env::temp_dir)
}

/// Default area under which client-registered project roots may live. The
/// whole filesystem, so a client may register any directory; an
/// administrator narrows it with `--projects-parent`.
pub fn default_projects_parent() -> PathBuf {
    PathBuf::from("/")
}

/// Default ignore pattern file: `$HOME/.rustty_ignore`, falling back to the
/// same root as `default_file_root()` when `HOME` is unset.
pub fn default_ignore_pattern() -> PathBuf {
    default_ignore_pattern_from(std::env::var_os("HOME"))
}

fn default_ignore_pattern_from(home: Option<std::ffi::OsString>) -> PathBuf {
    default_file_root_from(home).join(".rustty_ignore")
}

/// Default snapshot root under the platform data home, with a temp-dir fallback
/// for environments where the data home cannot be resolved.
pub fn default_snapshot_dir() -> PathBuf {
    default_data_dir("snapshots")
}

/// Default agent-run log root: sibling of the snapshot dir under the same
/// platform data home (`.../rustty/agent-runs`).
pub fn default_agent_log_dir() -> PathBuf {
    default_data_dir("agent-runs")
}

/// Default appearance catalog location: `catalog` beside the current
/// executable. `None` when the executable's own path cannot be determined.
pub fn default_themes_dir() -> Option<PathBuf> {
    let executable = std::env::current_exe().ok()?;
    Some(default_themes_dir_for(&executable))
}

fn default_themes_dir_for(executable: &Path) -> PathBuf {
    executable
        .parent()
        .map(|dir| dir.join("catalog"))
        .unwrap_or_else(|| PathBuf::from("catalog"))
}

fn default_vscode_dir(leaf: &str) -> PathBuf {
    default_data_dir(leaf)
}

/// The extension registry the gallery reads when none is configured.
pub(crate) const DEFAULT_GALLERY_URL: &str = "https://open-vsx.org";

/// A registry base: an http(s) URL with nothing that could break a request.
fn gallery_url(value: &str) -> Result<String, String> {
    let trimmed = value.trim_end_matches('/');
    let http = trimmed.starts_with("http://") || trimmed.starts_with("https://");
    if http
        && trimmed.len() > "https://".len()
        && !trimmed.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        Ok(trimmed.to_string())
    } else {
        Err("the gallery URL must be an http(s) URL".into())
    }
}

#[derive(Clone, Copy, Debug)]
enum DataPlatform {
    Linux,
    MacOs,
    Windows,
}

fn host_data_platform() -> DataPlatform {
    if cfg!(target_os = "windows") {
        DataPlatform::Windows
    } else if cfg!(target_os = "macos") {
        DataPlatform::MacOs
    } else {
        DataPlatform::Linux
    }
}

fn default_data_dir(leaf: &str) -> PathBuf {
    platform_data_dir(
        host_data_platform(),
        std::env::var("XDG_DATA_HOME").ok().as_deref(),
        std::env::var("APPDATA").ok().as_deref(),
        std::env::var("HOME")
            .ok()
            .or_else(|| std::env::var("USERPROFILE").ok())
            .as_deref(),
        leaf,
    )
}

fn platform_data_dir(
    platform: DataPlatform,
    xdg_data_home: Option<&str>,
    appdata: Option<&str>,
    home: Option<&str>,
    leaf: &str,
) -> PathBuf {
    let base = platform_data_base(platform, xdg_data_home, appdata, home);
    base.join(leaf)
}

fn platform_data_base(
    platform: DataPlatform,
    xdg_data_home: Option<&str>,
    appdata: Option<&str>,
    home: Option<&str>,
) -> PathBuf {
    let home = home.filter(|path| !path.is_empty()).map(PathBuf::from);
    let fallback = || std::env::temp_dir().join("rustty");
    match platform {
        DataPlatform::Windows => match appdata.filter(|path| !path.is_empty()) {
            Some(appdata) => PathBuf::from(appdata).join("rustty"),
            None => home
                .map(|home| home.join("AppData").join("Roaming").join("rustty"))
                .unwrap_or_else(fallback),
        },
        DataPlatform::MacOs => home
            .map(|home| {
                home.join("Library")
                    .join("Application Support")
                    .join("rustty")
            })
            .unwrap_or_else(fallback),
        DataPlatform::Linux => {
            if let Some(xdg) = xdg_data_home.filter(|path| !path.is_empty()) {
                return PathBuf::from(xdg).join("rustty");
            }
            home.map(|home| home.join(".local").join("share").join("rustty"))
                .unwrap_or_else(fallback)
        }
    }
}

/// Fully-populated baseline for tests that construct a `Config` directly
/// (the crate's tests and tauri both build struct literals, so every
/// new field needs one canonical default here).
#[cfg(test)]
impl Config {
    pub(crate) fn test_default() -> Self {
        Config {
            port: 0,
            interface: None,
            credential: None,
            auth_header: None,
            signal: 1,
            cwd: None,
            url_arg: false,
            writable: false,
            terminal_type: "xterm-256color".to_string(),
            client_options: vec![],
            check_origin: false,
            editor_path: None,
            agent_home: None,
            max_clients: 0,
            once: false,
            exit_no_conn: false,
            scrollback_lines: 1000,
            static_dir: None,
            index: None,
            file_root: None,
            projects_parent: None,
            ignore_pattern: None,
            file_text_limit: 2 * 1024 * 1024,
            file_upload_limit: 100 * 1024 * 1024,
            base_path: String::new(),
            desktop: false,
            ping_interval: 5,
            ssl: false,
            ssl_cert: None,
            ssl_key: None,
            debug: 3,
            log: None,
            snapshot_dir: None,
            engines_config: None,
            lsp_config: None,
            lsp_detect_path: None,
            agent_log_dir: None,
            themes_dir: None,
            vscode_server: None,
            vscode_node: None,
            vscode_extensions_dir: None,
            vscode_user_data_dir: None,
            vscode_vsix_dir: None,
            vscode_server_port: 0,
            vscode_lsp_port: 0,
            browser_extension_host: false,
            vscode_gallery_url: DEFAULT_GALLERY_URL.to_string(),
            command: vec![],
        }
    }
}

#[cfg(test)]
mod tests {
    /// Task 5.1: the public projection carries models/baseUrl plus *presence*
    /// of the API key env var — never its value or its secret name.
    #[test]
    fn public_projection_reports_presence_but_never_secret_values() {
        let registry = EngineRegistry::from_config_value(&serde_json::json!({
            "engines": {
                "claude": {
                    "cmd": "claude",
                    "args": ["-p", "{model}", "--base-url", "{baseUrl}"],
                    "env": {
                        "ANTHROPIC_API_KEY": "${secret:CLAUDE_TOKEN}",
                        "ANTHROPIC_BASE_URL": "{baseUrl}"
                    },
                    "models": ["sonnet", "haiku"],
                    "base_url": "https://api.example.test"
                }
            }
        }))
        .expect("registry parses");

        let info = &registry
            .public_list_with(&|name| name == "CLAUDE_TOKEN")
            .pop()
            .expect("one engine");
        assert_eq!(info.models, vec!["sonnet", "haiku"]);
        assert_eq!(info.base_url.as_deref(), Some("https://api.example.test"));
        assert_eq!(info.api_key_env.as_deref(), Some("ANTHROPIC_API_KEY"));
        assert!(info.api_key_set);
        assert!(!info.env_set["ANTHROPIC_BASE_URL"]);

        let encoded = serde_json::to_string(&registry.public_list_with(&|_| true)).unwrap();
        assert!(!encoded.contains("secret:"), "{encoded}");
        assert!(!encoded.contains("CLAUDE_TOKEN"), "{encoded}");
        assert!(!encoded.contains("${"), "{encoded}");
    }

    /// Task 5.2: a document written before `models`/`baseUrl` existed still
    /// loads (the stored template keeps unknown keys, new fields default).
    #[test]
    fn legacy_engine_documents_still_load() {
        let registry = EngineRegistry::from_config_value(&serde_json::json!({
            "engines": {
                "dsh": {
                    "cmd": "dsh",
                    "future_field": { "nested": true }
                }
            }
        }))
        .expect("legacy registry parses");
        let info = &registry.public_list_with(&|_| false)[0];
        assert!(info.models.is_empty());
        assert!(info.base_url.is_none());
        assert!(info.api_key_env.is_none());
    }

    use super::*;
    #[test]
    fn vscode_flags_defaults_and_help() {
        let config = Config::try_parse_from(["rustty"]).unwrap();
        assert!(config.vscode_server.is_none());
        assert_eq!(config.vscode_node(), PathBuf::from("node"));
        assert_eq!(config.vscode_server_port, 0);
        assert_eq!(config.vscode_lsp_port, 0);
        assert_eq!(config.vscode_gallery_url, DEFAULT_GALLERY_URL);
        assert_eq!(
            config.vscode_extensions_dir(),
            default_vscode_dir("extensions")
        );
        assert_eq!(config.vscode_user_data_dir(), default_vscode_dir("data"));
        assert_eq!(config.vscode_vsix_dir(), default_vscode_dir("vsix"));
        assert_eq!(
            platform_data_dir(
                DataPlatform::Linux,
                None,
                None,
                Some("/home/u"),
                "extensions"
            ),
            PathBuf::from("/home/u/.local/share/rustty/extensions")
        );
        assert_eq!(
            platform_data_dir(
                DataPlatform::MacOs,
                None,
                None,
                Some("/Users/u"),
                "snapshots"
            ),
            PathBuf::from("/Users/u/Library/Application Support/rustty/snapshots")
        );
        assert_eq!(
            platform_data_dir(
                DataPlatform::Windows,
                None,
                Some(r"C:\Users\u\AppData\Roaming"),
                Some(r"C:\Users\u"),
                "data"
            ),
            PathBuf::from(r"C:\Users\u\AppData\Roaming")
                .join("rustty")
                .join("data")
        );
        assert_eq!(
            platform_data_dir(
                DataPlatform::Windows,
                None,
                None,
                Some(r"C:\Users\u"),
                "vsix"
            ),
            PathBuf::from(r"C:\Users\u")
                .join("AppData")
                .join("Roaming")
                .join("rustty")
                .join("vsix")
        );
        assert_eq!(
            platform_data_dir(DataPlatform::Linux, None, None, None, "extensions"),
            std::env::temp_dir().join("rustty").join("extensions")
        );
        let config = Config::try_parse_from([
            "rustty",
            "--vscode-server",
            "/srv/vscode",
            "--vscode-node",
            "/opt/node",
            "--vscode-extensions-dir",
            "/exts",
            "--vscode-user-data-dir",
            "/user-data",
            "--vscode-vsix-dir",
            "/vsix",
            "--vscode-server-port",
            "9876",
            "--vscode-lsp-port",
            "9877",
            "--vscode-gallery-url",
            "https://registry.example/openvsx/",
        ])
        .unwrap();
        assert_eq!(config.vscode_server, Some(PathBuf::from("/srv/vscode")));
        assert_eq!(config.vscode_node(), PathBuf::from("/opt/node"));
        assert_eq!(config.vscode_extensions_dir(), PathBuf::from("/exts"));
        assert_eq!(config.vscode_user_data_dir(), PathBuf::from("/user-data"));
        assert_eq!(config.vscode_vsix_dir(), PathBuf::from("/vsix"));
        assert_eq!(config.vscode_server_port, 9876);
        assert_eq!(config.vscode_lsp_port, 9877);
        assert_eq!(
            config.vscode_gallery_url,
            "https://registry.example/openvsx"
        );
        for url in ["ftp://registry.example", "not a url", "https://"] {
            assert!(
                Config::try_parse_from(["rustty", "--vscode-gallery-url", url]).is_err(),
                "{url}"
            );
        }
        let help = Config::try_parse_from(["rustty", "--help"])
            .unwrap_err()
            .to_string();
        for flag in [
            "--vscode-server",
            "--vscode-node",
            "--vscode-extensions-dir",
            "--vscode-user-data-dir",
            "--vscode-vsix-dir",
            "--vscode-server-port",
            "--vscode-lsp-port",
            "--vscode-gallery-url",
        ] {
            assert!(help.contains(flag));
        }
    }

    #[test]
    fn vscode_launcher_resolves_package_or_file_and_rejects_loader() {
        let root = std::env::temp_dir().join(format!(
            "rustty-vscode-config-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&root).unwrap();
        let mut config = Config::test_default();
        assert!(config.vscode_launcher().unwrap().is_none());
        config.vscode_server = Some(root.clone());
        assert!(config.vscode_launcher().unwrap_err().contains("server.mjs"));
        std::fs::create_dir_all(root.join("server")).unwrap();
        std::fs::write(root.join("server").join("server.mjs"), "launcher").unwrap();
        assert_eq!(
            config.vscode_launcher().unwrap(),
            Some(root.join("server").join("server.mjs"))
        );
        config.vscode_server = Some(root.join("server").join("server.mjs"));
        assert_eq!(
            config.vscode_launcher().unwrap(),
            Some(root.join("server").join("server.mjs"))
        );
        let legacy = root.join("legacy");
        std::fs::create_dir_all(legacy.join("vscode")).unwrap();
        std::fs::write(legacy.join("vscode").join("server.mjs"), "launcher").unwrap();
        config.vscode_server = Some(legacy.clone());
        assert_eq!(
            config.vscode_launcher().unwrap(),
            Some(legacy.join("vscode").join("server.mjs"))
        );
        config.vscode_server = Some(root.join("server-main.js"));
        assert!(config.vscode_launcher().unwrap_err().contains("loader"));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn projects_parent_defaults_to_the_filesystem_root_and_an_explicit_value_wins() {
        let mut config = Config::try_parse_from(["rustty"]).expect("parse");
        config.apply_runtime_defaults();
        assert_eq!(config.projects_parent, Some(PathBuf::from("/")));

        let config = Config::try_parse_from(["rustty", "--projects-parent", "/srv/projects"])
            .expect("parse");
        assert_eq!(config.projects_parent, Some(PathBuf::from("/srv/projects")));
    }

    #[test]
    fn file_root_defaults_to_home_and_explicit_value_wins() {
        assert_eq!(
            default_file_root_from(Some(std::ffi::OsString::from("/home/u"))),
            PathBuf::from("/home/u")
        );

        let mut config = Config::try_parse_from(["rustty"]).expect("parse");
        config.apply_runtime_defaults();
        assert_eq!(config.file_root, Some(default_file_root()));

        let config =
            Config::try_parse_from(["rustty", "--file-root", "/srv/workspace"]).expect("parse");
        assert_eq!(config.file_root, Some(PathBuf::from("/srv/workspace")));
    }

    #[test]
    fn explicit_snapshot_dir_wins_over_the_default() {
        let config =
            Config::try_parse_from(["rustty", "--snapshot-dir", "/var/tmp/snaps"]).expect("parse");
        assert_eq!(config.snapshot_dir(), PathBuf::from("/var/tmp/snaps"));
    }

    #[test]
    fn default_snapshot_dir_prefers_xdg_data_home() {
        let dir = |xdg, appdata, home| {
            platform_data_dir(DataPlatform::Linux, xdg, appdata, home, "snapshots")
        };
        assert_eq!(
            dir(Some("/data"), None, Some("/home/u")),
            PathBuf::from("/data/rustty/snapshots")
        );
        assert_eq!(
            dir(None, None, Some("/home/u")),
            PathBuf::from("/home/u/.local/share/rustty/snapshots")
        );
        // Empty values fall through to the next source.
        assert_eq!(
            dir(Some(""), None, Some("/home/u")),
            PathBuf::from("/home/u/.local/share/rustty/snapshots")
        );
        assert_eq!(
            dir(None, None, None),
            std::env::temp_dir().join("rustty").join("snapshots")
        );
    }

    #[test]
    fn platform_data_dirs_follow_each_os_layout() {
        assert_eq!(
            platform_data_dir(
                DataPlatform::MacOs,
                Some("/ignored"),
                Some("/ignored"),
                Some("/Users/u"),
                "agent-runs"
            ),
            PathBuf::from("/Users/u/Library/Application Support/rustty/agent-runs")
        );
        assert_eq!(
            platform_data_dir(
                DataPlatform::Windows,
                Some("/ignored"),
                Some(r"C:\Users\u\AppData\Roaming"),
                Some(r"C:\Users\u"),
                "vscode-extensions"
            ),
            PathBuf::from(r"C:\Users\u\AppData\Roaming")
                .join("rustty")
                .join("vscode-extensions")
        );
        assert_eq!(
            platform_data_dir(DataPlatform::MacOs, None, None, None, "data"),
            std::env::temp_dir().join("rustty").join("data")
        );
    }

    #[test]
    fn ignore_pattern_flag_parses_into_the_config() {
        let config = Config::try_parse_from(["rustty", "--ignore-pattern", "/srv/.watchignore"])
            .expect("parse");
        assert_eq!(
            config.ignore_pattern,
            Some(PathBuf::from("/srv/.watchignore"))
        );
        assert_eq!(config.ignore_pattern(), PathBuf::from("/srv/.watchignore"));

        let config = Config::try_parse_from(["rustty"]).expect("parse");
        assert!(config.ignore_pattern.is_none());
        assert_eq!(config.ignore_pattern(), default_ignore_pattern());
        assert_eq!(
            default_ignore_pattern_from(Some(std::ffi::OsString::from("/home/u"))),
            PathBuf::from("/home/u/.rustty_ignore")
        );
    }

    #[test]
    fn help_lists_the_snapshot_dir_flag() {
        let err = Config::try_parse_from(["rustty", "--help"]).unwrap_err();
        assert!(err.to_string().contains("--snapshot-dir"));
    }

    /// The app shell index defaults to `index.html` / `index.htm` under
    /// `--static-dir`; an explicit `--index` replaces that lookup.
    #[test]
    fn index_candidates_prefer_the_explicit_file_then_the_static_dir_default() {
        let mut config = Config::try_parse_from(["rustty"]).expect("parse");
        assert!(config.index_candidates().is_empty());

        config.static_dir = Some("/srv/web".to_string());
        assert_eq!(
            config.index_candidates(),
            vec![
                PathBuf::from("/srv/web/index.html"),
                PathBuf::from("/srv/web/index.htm"),
            ]
        );

        config.index = Some("/opt/shell/index.html".to_string());
        assert_eq!(
            config.index_candidates(),
            vec![PathBuf::from("/opt/shell/index.html")]
        );
    }

    #[test]
    fn help_lists_the_agent_channel_flags() {
        let err = Config::try_parse_from(["rustty", "--help"]).unwrap_err();
        let help = err.to_string();
        assert!(help.contains("--engines-config"));
        assert!(help.contains("--agent-log-dir"));
    }

    /// Task 3.2: `--themes-dir` resolution order (design D7) — the flag
    /// wins; absent, the default is `catalog` beside the current executable.
    #[test]
    fn explicit_themes_dir_wins_over_the_default() {
        let config =
            Config::try_parse_from(["rustty", "--themes-dir", "/srv/catalog"]).expect("parse");
        assert_eq!(config.themes_dir(), Some(PathBuf::from("/srv/catalog")));
    }

    #[test]
    fn default_themes_dir_is_catalog_beside_the_executable() {
        assert_eq!(
            default_themes_dir_for(Path::new("/opt/rustty/ttyd")),
            PathBuf::from("/opt/rustty/catalog")
        );
        assert_eq!(
            default_themes_dir_for(Path::new("rustty")),
            PathBuf::from("catalog")
        );
        // The real resolution consults the running executable (the test
        // binary here); it must always land beside it in a `catalog` dir.
        let resolved = Config::test_default()
            .themes_dir()
            .expect("executable path resolvable in tests");
        let expected = std::env::current_exe()
            .unwrap()
            .parent()
            .unwrap()
            .join("catalog");
        assert_eq!(resolved, expected);
    }

    #[test]
    fn help_lists_the_themes_dir_flag() {
        let err = Config::try_parse_from(["rustty", "--help"]).unwrap_err();
        assert!(err.to_string().contains("--themes-dir"));
    }

    #[test]
    fn agent_flags_parse_into_the_config() {
        let config = Config::try_parse_from([
            "rustty",
            "--engines-config",
            "/srv/config.json",
            "--agent-log-dir",
            "/srv/agent-runs",
        ])
        .expect("parse");
        assert_eq!(
            config.engines_config,
            Some(PathBuf::from("/srv/config.json"))
        );
        assert_eq!(config.agent_log_dir(), PathBuf::from("/srv/agent-runs"));
    }

    /// Task 1.1: `--lsp-config` parses into the config and is absent by
    /// default (absent flag = empty registry, design Migration Plan); the
    /// PATH-detection seam is not a CLI flag.
    #[test]
    fn lsp_config_flag_parses_into_the_config() {
        let config =
            Config::try_parse_from(["rustty", "--lsp-config", "/srv/config.json"]).expect("parse");
        assert_eq!(config.lsp_config, Some(PathBuf::from("/srv/config.json")));

        let config = Config::try_parse_from(["rustty"]).expect("parse");
        assert!(config.lsp_config.is_none());
        assert!(config.lsp_detect_path.is_none());
    }

    #[test]
    fn help_lists_the_lsp_config_flag() {
        let err = Config::try_parse_from(["rustty", "--help"]).unwrap_err();
        assert!(err.to_string().contains("--lsp-config"));
    }

    /// Task 1.2: `Config::load_lsp` mirrors `load_engines` — no flag means an
    /// empty registry, a named document loads, and a named-but-invalid or
    /// unreadable file fails fast with the file named in the error.
    #[tokio::test]
    async fn load_lsp_reads_the_named_document_and_fails_fast_on_invalid_files() {
        let dir = std::env::temp_dir().join(format!(
            "rustty-lsp-config-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        tokio::fs::create_dir_all(&dir).await.unwrap();

        // No flag: empty registry, no error.
        assert!(Config::test_default().load_lsp().await.unwrap().is_empty());

        let valid = dir.join("valid.json");
        tokio::fs::write(
            &valid,
            r#"{"lsp": {"rust-analyzer": {"cmd": "rust-analyzer", "languages": {"rs": "rust"}}}}"#,
        )
        .await
        .unwrap();
        let mut config = Config::test_default();
        config.lsp_config = Some(valid);
        assert_eq!(config.load_lsp().await.unwrap().len(), 1);

        // Invalid JSON: error names the file.
        let invalid = dir.join("invalid.json");
        tokio::fs::write(&invalid, "{not json").await.unwrap();
        config.lsp_config = Some(invalid.clone());
        let error = config.load_lsp().await.unwrap_err().to_string();
        assert!(
            error.contains("invalid lsp config") && error.contains(&invalid.display().to_string()),
            "{error}"
        );

        // Missing file: a read error naming the file, never a silent empty
        // registry (spec "Invalid file fails startup").
        let missing = dir.join("missing.json");
        config.lsp_config = Some(missing.clone());
        let error = config.load_lsp().await.unwrap_err().to_string();
        assert!(
            error.contains("cannot read lsp config")
                && error.contains(&missing.display().to_string()),
            "{error}"
        );

        let _ = tokio::fs::remove_dir_all(&dir).await;
    }

    #[test]
    fn default_agent_log_dir_mirrors_the_snapshot_dir_layout() {
        let dir = |xdg, appdata, home| {
            platform_data_dir(DataPlatform::Linux, xdg, appdata, home, "agent-runs")
        };
        assert_eq!(
            dir(Some("/data"), None, Some("/home/u")),
            PathBuf::from("/data/rustty/agent-runs")
        );
        assert_eq!(
            dir(None, None, Some("/home/u")),
            PathBuf::from("/home/u/.local/share/rustty/agent-runs")
        );
        assert_eq!(
            dir(None, None, None),
            std::env::temp_dir().join("rustty").join("agent-runs")
        );
    }

    /// Task 6.1: template resolution — a full engines document parses into
    /// templates, defaults apply, and unknown engines stay unknown.
    #[test]
    fn engine_registry_parses_templates_and_rejects_unknown_names() {
        let registry = EngineRegistry::from_config_json(
            r#"{
                "env": [],
                "args": [],
                "engines": {
                    "echo-ish": {
                        "cmd": "/bin/sh",
                        "args": ["-c", "cat"],
                        "env": { "API_KEY": "${secret:TEST_ENGINE_KEY}", "PLAIN": "literal" },
                        "prompt_via": "argv-last",
                        "resume_flag": ["--session-id", "{sessionId}"]
                    },
                    "minimal": { "cmd": "true" }
                }
            }"#,
        )
        .expect("registry parses");

        assert_eq!(registry.len(), 2);
        // Unknown-engine rejection data: an absent name resolves to None.
        assert!(registry.get("ghost-engine").is_none());
        assert!(registry.get("").is_none());

        let echo = registry.get("echo-ish").unwrap();
        assert_eq!(echo.prompt_via, PromptVia::ArgvLast);

        // Defaults: prompt_via = stdin, empty args/env/resume_flag.
        let minimal = registry.get("minimal").unwrap();
        assert_eq!(minimal.prompt_via, PromptVia::Stdin);
        assert!(minimal.args.is_empty());
        assert!(minimal.env.is_empty());
        assert!(minimal.resume_flag.is_empty());
    }

    #[test]
    fn missing_or_null_engines_section_yields_an_empty_registry() {
        // Migration Plan: absent engines section = empty registry.
        let registry = EngineRegistry::from_config_json(r#"{"env": [], "args": []}"#).unwrap();
        assert!(registry.is_empty());
        let registry = EngineRegistry::from_config_json(r#"{"engines": null}"#).unwrap();
        assert!(registry.is_empty());
        assert!(registry.public_list().is_empty());
    }

    #[test]
    fn invalid_engine_documents_are_rejected() {
        for text in [
            "not json",
            r#"{"engines": []}"#,
            r#"{"engines": {"a": {"cmd": ""}}}"#,
            r#"{"engines": {"": {"cmd": "x"}}}"#,
            r#"{"engines": {"a": {"args": ["x"]}}}"#,
            r#"{"engines": {"a": {"cmd": "x", "prompt_via": "carrier-pigeon"}}}"#,
        ] {
            assert!(
                EngineRegistry::from_config_json(text).is_err(),
                "must reject: {text}"
            );
        }
    }

    /// Task 6.1: `${secret:NAME}` resolution — substitution, embedding,
    /// literals, missing and malformed references.
    #[test]
    fn secret_references_resolve_through_the_lookup() {
        let lookup = |name: &str| (name == "TEST_ENGINE_KEY").then(|| "s3cr3t-value".to_string());

        assert_eq!(
            resolve_secret_refs("${secret:TEST_ENGINE_KEY}", &lookup).unwrap(),
            "s3cr3t-value"
        );
        assert_eq!(
            resolve_secret_refs("key=${secret:TEST_ENGINE_KEY};", &lookup).unwrap(),
            "key=s3cr3t-value;"
        );
        assert_eq!(
            resolve_secret_refs("plain literal", &lookup).unwrap(),
            "plain literal"
        );
        assert_eq!(resolve_secret_refs("", &lookup).unwrap(), "");

        // Missing environment variable: named error, no silent empty value.
        assert_eq!(
            resolve_secret_refs("${secret:OTHER_KEY}", &lookup),
            Err(SecretError::Missing("OTHER_KEY".to_string()))
        );
        // Malformed references never pass through literally.
        for malformed in [
            "${secret:}",
            "${secret:9BAD}",
            "${secret:UNTERMINATED",
            "${secret:a b}",
        ] {
            assert!(
                matches!(
                    resolve_secret_refs(malformed, &lookup),
                    Err(SecretError::Malformed(_))
                ),
                "must be malformed: {malformed}"
            );
        }
    }

    #[test]
    fn template_env_resolution_reports_missing_secrets_by_name() {
        let template = EngineTemplate {
            cmd: "dsh".to_string(),
            args: vec![],
            env: BTreeMap::from([(
                "DEEPSEEK_API_KEY".to_string(),
                "${secret:ABSENT_XYZZY}".to_string(),
            )]),
            prompt_via: PromptVia::Stdin,
            resume_flag: vec![],
            models: vec![],
            base_url: None,
        };
        let error = template
            .resolved_env(&|_| None)
            .expect_err("missing secret must fail");
        assert_eq!(error, SecretError::Missing("ABSENT_XYZZY".to_string()));
        // The error text names the reference, never a value.
        assert!(error.to_string().contains("ABSENT_XYZZY"));

        let resolved = template
            .resolved_env(&|name| (name == "ABSENT_XYZZY").then(|| "resolved".to_string()))
            .expect("resolves");
        assert_eq!(resolved["DEEPSEEK_API_KEY"], "resolved");
    }

    /// Task 6.1: argv assembly — resume flag substitution and both prompt
    /// channels.
    #[test]
    fn build_argv_applies_resume_flag_and_prompt_channel() {
        let template = EngineTemplate {
            cmd: "dsh".to_string(),
            args: vec!["headless".to_string(), "--json".to_string()],
            env: BTreeMap::new(),
            prompt_via: PromptVia::Stdin,
            resume_flag: vec!["--session-id".to_string(), "{sessionId}".to_string()],
            models: vec![],
            base_url: None,
        };

        // stdin channel: the prompt never appears in argv.
        assert_eq!(
            template.build_argv(Some("session-42"), "do the thing"),
            vec!["dsh", "headless", "--json", "--session-id", "session-42"]
        );
        // No session id: no resume flag.
        assert_eq!(
            template.build_argv(None, "do the thing"),
            vec!["dsh", "headless", "--json"]
        );

        let mut argv_last = template.clone();
        argv_last.prompt_via = PromptVia::ArgvLast;
        assert_eq!(
            argv_last.build_argv(Some("session-42"), "do the thing"),
            vec![
                "dsh",
                "headless",
                "--json",
                "--session-id",
                "session-42",
                "do the thing"
            ]
        );
        assert_eq!(
            argv_last.build_argv(None, "do the thing"),
            vec!["dsh", "headless", "--json", "do the thing"]
        );
    }

    /// Task 6.1: serialized registry responses never contain env secret
    /// values — neither resolved values nor `${secret:...}` references.
    #[test]
    fn serialized_engine_listing_never_carries_secret_values() {
        let registry = EngineRegistry::from_config_json(
            r#"{
                "engines": {
                    "dsh-headless": {
                        "cmd": "dsh",
                        "args": ["headless", "--json"],
                        "env": { "DEEPSEEK_API_KEY": "${secret:DEEPSEEK_API_KEY}" },
                        "prompt_via": "stdin",
                        "resume_flag": ["--session-id", "{sessionId}"]
                    }
                }
            }"#,
        )
        .unwrap();

        // The server-side resolution path works with a real value...
        let secret_value = "sk-TOP-SECRET-do-not-leak";
        let resolved = registry
            .get("dsh-headless")
            .unwrap()
            .resolved_env(&|name| (name == "DEEPSEEK_API_KEY").then(|| secret_value.to_string()))
            .expect("resolves");
        assert_eq!(resolved["DEEPSEEK_API_KEY"], secret_value);

        // ...but the wire-facing serialization carries names only.
        let json = serde_json::to_string(&registry.public_list()).unwrap();
        assert!(!json.contains(secret_value), "{json}");
        assert!(!json.contains("${secret:"), "{json}");
        assert!(!json.contains("sk-TOP-SECRET"), "{json}");

        let listing: serde_json::Value = serde_json::from_str(&json).unwrap();
        let entry = &listing[0];
        assert_eq!(entry["name"], "dsh-headless");
        assert_eq!(entry["cmd"], "dsh");
        assert_eq!(entry["args"][0], "headless");
        assert_eq!(entry["promptVia"], "stdin");
        assert_eq!(entry["resumeFlag"][1], "{sessionId}");
        // Env NAMES are safe and useful for config debugging; values are not.
        assert_eq!(entry["envNames"][0], "DEEPSEEK_API_KEY");
        assert!(entry.get("env").is_none(), "raw env map must not serialize");
    }

    #[test]
    fn vscode_server_defaults_to_parent_of_static_dir() {
        let mut config =
            Config::try_parse_from(["rustty", "--static-dir", "/srv/out/web"]).expect("parse");
        config.apply_runtime_defaults();
        assert_eq!(config.vscode_server, Some(PathBuf::from("/srv/out")));

        let mut config = Config::try_parse_from([
            "rustty",
            "--static-dir",
            "/srv/out/web",
            "--vscode-server",
            "/srv/custom-vscode",
        ])
        .expect("parse");
        config.apply_runtime_defaults();
        assert_eq!(
            config.vscode_server,
            Some(PathBuf::from("/srv/custom-vscode"))
        );

        let mut config = Config::try_parse_from(["rustty"]).expect("parse");
        config.apply_runtime_defaults();
        assert!(config.vscode_server.is_none());
    }
}
