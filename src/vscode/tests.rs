use super::*;
use axum::{
    body::Body,
    http::{Request as HttpRequest, StatusCode},
    Router,
};
use serde_json::{json, Value};
use tower::ServiceExt;

const LAUNCHER: &str = r#"import sys, os, json, time, threading, subprocess
from pathlib import Path
from http.server import HTTPServer, BaseHTTPRequestHandler
args = sys.argv[1:]
here = Path(__file__).resolve().parent
assert Path.cwd() == (here.parent if here.name == 'server' else here)
def arg(key): return args[args.index(key)+1]
data = Path(arg('--user-data-dir'))
exts = Path(arg('--extensions-dir'))
assert data.is_absolute() and exts.is_absolute()
mode = (data.parent/'mode').read_text().strip() if (data.parent/'mode').exists() else 'ready'
with (data/'calls').open('a') as f: f.write(json.dumps(args)+'\n')
store = exts/'installed.json'
installed = json.loads(store.read_text()) if store.exists() else ['prior.extension@1.0.0']
if '--write-facade' in args:
    assert '--bind-addr' not in args and '--install-extension' not in args
    if mode == 'facade_build_fail':
        print('PRIVATE CHILD LOG cannot build the facade', flush=True)
        sys.exit(4)
    version_file = data.parent/'facade-version'
    version = version_file.read_text().strip() if version_file.exists() else '1.103.0'
    target = data/'ttyx-facade'/('ttyx-language-facade-'+version+'.vsix')
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text('archive')
    print(json.dumps({'id':'ttyx.language-facade','version':version,'path':str(target)}), flush=True)
    sys.exit(0)
if '--install-extension' in args:
    child = subprocess.Popen([sys.executable,'-c','import time; time.sleep(60)'])
    with (data/'descendants').open('a') as f: f.write(str(child.pid)+'\n')
    assert '--force' in args and '--bind-addr' not in args
    live = data/'live'
    if live.exists():
        try: os.kill(int(live.read_text()),0); sys.exit(42)
        except ProcessLookupError: pass
    name = Path(arg('--install-extension')).name
    print('PRIVATE CHILD LOG '+('x'*100000), flush=True)
    if 'hang' in name: time.sleep(60)
    if 'bad' in name: sys.exit(3)
    if name.startswith('ttyx-language-facade-'):
        if mode == 'facade_install_fail': sys.exit(5)
        installed = [item for item in installed if not item.startswith('ttyx.language-facade@')]
        installed.append('ttyx.language-facade@'+name[len('ttyx-language-facade-'):-len('.vsix')])
    else:
        installed.append('fixture.'+Path(name).stem.lower()+'@2.0.0')
    store.write_text(json.dumps(installed))
    sys.exit(0)
if '--list-extensions' in args:
    assert '--show-versions' in args and '--bind-addr' not in args
    print('unrelated startup logs')
    if mode == 'empty': sys.exit(0)
    for item in installed: print(item)
    print('optional.extension')
    print('log prefix fake.extension@3.0.0')
    sys.exit(0)
assert '--disable-telemetry' in args and '--disable-update-check' in args
gallery = arg('--gallery-url')
assert gallery.startswith('http://') or gallery.startswith('https://')
host,port = arg('--bind-addr').split(':')
assert host == '127.0.0.1' and int(port)>0
relay_host,relay_port = arg('--lsp-bind-addr').split(':')
assert relay_host == '127.0.0.1' and int(relay_port)>0
(data/'live').write_text(str(os.getpid()))
countfile = data/'starts'
count = int(countfile.read_text())+1 if countfile.exists() else 1
countfile.write_text(str(count))
desc = subprocess.Popen([sys.executable,'-c','import time; time.sleep(60)'])
with (data/'descendants').open('a') as f: f.write(str(desc.pid)+'\n')
if mode == 'fail':
    print('PRIVATE CHILD LOG initialization failed', flush=True)
    sys.exit(7)
if mode == 'exhaust' or (mode == 'crash_once' and count == 1):
    threading.Timer(0.35, lambda: os._exit(9)).start()
started = time.monotonic()
class Handler(BaseHTTPRequestHandler):
    def record(self, method, body=None):
        with (data/'gallery').open('a') as f:
            f.write(json.dumps({'method': method, 'path': self.path, 'body': body, 'starts': count})+'\n')
    def answer(self, code, payload, headers=()):
        body = json.dumps(payload).encode()
        self.send_response(code)
        self.send_header('Content-Type','application/json')
        self.send_header('Content-Length',str(len(body)))
        for name, value in headers: self.send_header(name, value)
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        ready = mode != 'never' and (mode != 'delay' or time.monotonic()-started>0.4)
        path = self.path.split('?')[0]
        if path == '/healthz':
            self.send_response(204 if ready else 503)
            self.end_headers()
            return
        if not ready or not path.startswith('/gallery/'):
            self.send_response(503)
            self.end_headers()
            return
        self.record('GET')
        if path == '/gallery/search':
            self.answer(200, {'registry': gallery, 'offset': 0, 'totalSize': 0, 'extensions': []})
        elif path == '/gallery/icon':
            self.send_response(200)
            self.send_header('Content-Type','image/png')
            self.send_header('Cache-Control','private, max-age=3600')
            self.send_header('Content-Length','4')
            self.end_headers()
            self.wfile.write(b'\x89PNG')
        elif path.startswith('/gallery/extensions/'):
            self.answer(200, {'registry': gallery, 'extension': {'id': 'acme.app'}})
        else:
            self.answer(404, {'error': 'gallery_not_found', 'message': 'no gallery route'})
    def do_POST(self):
        length = int(self.headers.get('Content-Length') or 0)
        body = self.rfile.read(length).decode() if length else ''
        self.record('POST', body)
        if self.path == '/gallery/install':
            self.answer(200, {'registry': gallery, 'results': [{'id': json.loads(body)['id'], 'version': '1.0.0', 'ok': True}]})
        elif self.path == '/gallery/uninstall':
            self.answer(200, {'registry': gallery, 'results': [{'id': json.loads(body)['id'], 'version': '1.0.0', 'ok': False, 'error': "Cannot uninstall 'acme.lib' extension. 'acme.app' extension depends on this."}]})
        else:
            self.answer(404, {'error': 'gallery_not_found', 'message': 'no gallery route'})
    def log_message(self,*args): pass
HTTPServer((host,int(port)), Handler).serve_forever()
"#;

struct Fixture {
    root: PathBuf,
    config: Config,
}
impl Fixture {
    async fn new(mode: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "ttyx-vscode-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        tokio::fs::create_dir_all(root.join("data")).await.unwrap();
        tokio::fs::create_dir_all(root.join("archives"))
            .await
            .unwrap();
        tokio::fs::write(root.join("launcher.py"), LAUNCHER)
            .await
            .unwrap();
        tokio::fs::write(root.join("mode"), mode).await.unwrap();
        let mut config = Config::test_default();
        config.vscode_server = Some(root.join("launcher.py"));
        config.vscode_node = Some(PathBuf::from("/usr/bin/python3"));
        config.vscode_user_data_dir = Some(root.join("data"));
        config.vscode_extensions_dir = Some(root.join("extensions"));
        config.vscode_vsix_dir = Some(root.join("archives"));
        Self { root, config }
    }
    fn manager(&self) -> Manager {
        Manager::with_limits(
            &self.config,
            Limits {
                readiness: Duration::from_secs(2),
                cli: Duration::from_millis(300),
            },
        )
    }
    fn calls(&self) -> Vec<Vec<String>> {
        std::fs::read_to_string(self.root.join("data/calls"))
            .unwrap_or_default()
            .lines()
            .map(|s| serde_json::from_str(s).unwrap())
            .collect()
    }
    /// Every gallery request the launcher answered, in order.
    fn gallery(&self) -> Vec<Value> {
        std::fs::read_to_string(self.root.join("data/gallery"))
            .unwrap_or_default()
            .lines()
            .filter_map(|line| serde_json::from_str(line).ok())
            .collect()
    }
    /// How many `--install-extension` calls targeted a path containing `marker`.
    fn installs(&self, marker: &str) -> usize {
        self.calls()
            .iter()
            .filter(|args| args.contains(&"--install-extension".to_string()))
            .filter(|args| args.iter().any(|arg| arg.contains(marker)))
            .count()
    }
    async fn installed(&self, entries: &[&str]) {
        tokio::fs::create_dir_all(self.root.join("extensions"))
            .await
            .unwrap();
        tokio::fs::write(
            self.root.join("extensions/installed.json"),
            serde_json::to_string(entries).unwrap(),
        )
        .await
        .unwrap();
    }
    async fn archive(&self, name: &str) {
        tokio::fs::write(self.root.join("archives").join(name), "archive")
            .await
            .unwrap();
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

async fn state(manager: &Manager, expected: ServerState) -> Status {
    timeout(Duration::from_secs(20), async {
        let mut updates = manager.status.clone();
        loop {
            let value = updates.borrow_and_update().clone();
            if value.state == expected {
                return value;
            }
            updates.changed().await.unwrap();
        }
    })
    .await
    .unwrap_or_else(|_| panic!("expected {expected:?}, got {:?}", manager.status()))
}

fn alive(pid: u32) -> bool {
    #[cfg(target_os = "linux")]
    {
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat"));
        return stat
            .ok()
            .is_some_and(|s| !s.split_once(") ").unwrap().1.starts_with('Z'));
    }
    #[cfg(not(target_os = "linux"))]
    unsafe {
        libc::kill(pid as i32, 0) == 0
    }
}

async fn gone(pid: u32) {
    timeout(Duration::from_secs(3), async {
        while alive(pid) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap_or_else(|_| panic!("pid {pid} survived"));
}

async fn descendants_gone(fixture: &Fixture) {
    for line in std::fs::read_to_string(fixture.root.join("data/descendants"))
        .unwrap_or_default()
        .lines()
    {
        gone(line.parse().unwrap()).await;
    }
}

#[tokio::test]
async fn disabled_manager_spawns_nothing() {
    let manager = Manager::new(&Config::test_default());
    assert_eq!(manager.status().state, ServerState::NotConfigured);
    assert!(!manager.status().configured);
    assert!(manager.status().pid.is_none());
    assert_eq!(
        manager.restart().await.unwrap_err(),
        "vscode_not_configured"
    );
    assert_eq!(manager.sync().await.unwrap_err(), "vscode_not_configured");
    assert_eq!(
        manager.inventory().await.unwrap_err(),
        "vscode_not_configured"
    );
    manager.stop().await;
}

/// The browser extension host's opt-in is configuration, not supervisor state:
/// the status route reports it whether or not a VS Code server is configured,
/// and it is off unless the operator asked for it.
#[tokio::test]
async fn api_status_reports_the_browser_extension_host_opt_in() {
    let mut config = Config::test_default();
    let app = crate::build_app(config.clone()).await.unwrap();
    let (code, value) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["browserExtensionHost"], false);

    config.browser_extension_host = true;
    let app = crate::build_app(config).await.unwrap();
    let (_, value) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(value["browserExtensionHost"], true);
}

/// The opt-in can be turned on and off while the server runs, and the choice
/// outlives it: a stored choice is read over the flag on the next start. A
/// request that names no boolean changes nothing.
#[tokio::test]
async fn the_browser_extension_host_opt_in_is_toggled_and_stored() {
    let root = std::env::temp_dir().join(format!(
        "ttyx-host-opt-in-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    tokio::fs::create_dir_all(&root).await.unwrap();
    let mut config = Config::test_default();
    config.vscode_user_data_dir = Some(root.join("data"));

    let app = crate::build_app(config.clone()).await.unwrap();
    let (code, value) = respond(
        &app,
        "POST",
        "/api/vscode/browser-extension-host",
        None,
        None,
        r#"{"enabled":true}"#,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["browserExtensionHost"], true);

    let (code, _) = respond(
        &app,
        "POST",
        "/api/vscode/browser-extension-host",
        None,
        None,
        "{}",
    )
    .await;
    assert_eq!(code, StatusCode::BAD_REQUEST);

    // A server that never saw the toggle reads the stored choice.
    let app = crate::build_app(config.clone()).await.unwrap();
    let (_, value) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(value["browserExtensionHost"], true);

    let (code, value) = respond(
        &app,
        "POST",
        "/api/vscode/browser-extension-host",
        None,
        None,
        r#"{"enabled":false}"#,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["browserExtensionHost"], false);

    // The stored choice wins over a flag that is still passed.
    let mut flagged = config.clone();
    flagged.browser_extension_host = true;
    let app = crate::build_app(flagged).await.unwrap();
    let (_, value) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(value["browserExtensionHost"], false);

    let _ = std::fs::remove_dir_all(&root);
}

/// Turning the opt-in on while the server runs restarts it, so the pipe
/// listener is passed; turning it off withholds it again.
#[tokio::test]
async fn toggling_the_opt_in_restarts_the_server_with_and_without_the_pipe() {
    let fixture = Fixture::new("ready").await;
    let manager = fixture.manager();
    state(&manager, ServerState::Running).await;

    let status = manager.set_browser_extension_host(true).await.unwrap();
    assert_eq!(status.state, ServerState::Running);
    let pipe = status
        .pipe_address
        .clone()
        .expect("the pipe listener is reported");
    let args = fixture
        .calls()
        .into_iter()
        .filter(|args| args.contains(&"--bind-addr".to_string()))
        .next_back()
        .expect("a server launch");
    let at = args
        .iter()
        .position(|arg| arg == "--pipe-bind-addr")
        .expect("the restarted server is passed the pipe listener");
    assert_eq!(pipe, args[at + 1]);

    let status = manager.set_browser_extension_host(false).await.unwrap();
    assert_eq!(status.state, ServerState::Running);
    assert!(status.pipe_address.is_none());
    let args = fixture
        .calls()
        .into_iter()
        .filter(|args| args.contains(&"--bind-addr".to_string()))
        .next_back()
        .expect("a server launch");
    assert!(!args.iter().any(|arg| arg == "--pipe-bind-addr"));

    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn readiness_exact_arguments_and_stop_reap() {
    let fixture = Fixture::new("delay").await;
    let manager = fixture.manager();
    assert_eq!(manager.status().state, ServerState::Starting);
    let status = state(&manager, ServerState::Running).await;
    assert!(status
        .base_url
        .as_ref()
        .unwrap()
        .starts_with("http://127.0.0.1:"));
    assert_eq!(status.extensions_dir, fixture.root.join("extensions"));
    let calls = fixture.calls();
    let args = calls
        .iter()
        .find(|args| args.contains(&"--bind-addr".to_string()))
        .expect("a server launch");
    assert_eq!(args.len(), 12);
    assert_eq!(args[0], "--bind-addr");
    assert_eq!(args[2], "--user-data-dir");
    assert_eq!(args[4], "--extensions-dir");
    assert_eq!(args[6], "--gallery-url");
    assert_eq!(args[7], crate::config::DEFAULT_GALLERY_URL);
    assert_eq!(args[8], "--lsp-bind-addr");
    assert_eq!(
        args[10..],
        ["--disable-telemetry", "--disable-update-check"]
    );
    // The reserved relay port is both passed to the launcher and exposed.
    assert_eq!(status.relay_address.as_deref(), Some(args[9].as_str()));
    let pid = status.pid.unwrap();
    manager.stop().await;
    gone(pid).await;
    assert!(
        !PathBuf::from(format!("/proc/{pid}")).exists(),
        "direct child must be reaped"
    );
    descendants_gone(&fixture).await;
}

/// The node extension-host pipe is reserved, passed to the launcher and
/// reported only with the browser extension host's opt-in.
#[tokio::test]
async fn the_pipe_listener_is_passed_and_reported_only_with_the_opt_in() {
    let mut fixture = Fixture::new("ready").await;
    fixture.config.browser_extension_host = true;
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    let args = fixture
        .calls()
        .into_iter()
        .find(|args| args.contains(&"--bind-addr".to_string()))
        .expect("a server launch");
    let at = args
        .iter()
        .position(|arg| arg == "--pipe-bind-addr")
        .expect("the pipe listener is passed to the launcher");
    assert_eq!(status.pipe_address.as_deref(), Some(args[at + 1].as_str()));
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn readiness_timeout_and_initialization_failure_are_bounded() {
    for mode in ["never", "fail"] {
        let fixture = Fixture::new(mode).await;
        let manager = fixture.manager();
        let status = state(&manager, ServerState::Failed).await;
        assert!(status.pid.is_none());
        assert!(status.base_url.is_none());
        assert!(status.last_error.as_ref().unwrap().len() <= ERROR_LIMIT);
        assert!(!status.last_error.unwrap().contains("PRIVATE CHILD LOG"));
        manager.stop().await;
        descendants_gone(&fixture).await;
    }
}

#[tokio::test]
async fn missing_launcher_node_and_package_metadata_report_failed() {
    let mut fixture = Fixture::new("ready").await;
    fixture.config.vscode_node = Some(fixture.root.join("missing-node"));
    let manager = fixture.manager();
    assert!(state(&manager, ServerState::Failed)
        .await
        .last_error
        .unwrap()
        .contains("cannot spawn"));
    manager.stop().await;
    fixture.config.vscode_server = Some(fixture.root.join("missing-launcher"));
    let manager = fixture.manager();
    assert!(state(&manager, ServerState::Failed)
        .await
        .last_error
        .unwrap()
        .contains("launcher"));
    manager.stop().await;
    tokio::fs::create_dir_all(fixture.root.join("vscode"))
        .await
        .unwrap();
    tokio::fs::write(fixture.root.join("vscode/server.mjs"), LAUNCHER)
        .await
        .unwrap();
    fixture.config.vscode_server = Some(fixture.root.clone());
    let manager = fixture.manager();
    assert!(state(&manager, ServerState::Failed)
        .await
        .last_error
        .unwrap()
        .contains("package.json"));
    manager.stop().await;
}

#[tokio::test]
async fn sorted_install_failure_timeout_inventory_and_serial_sync() {
    let fixture = Fixture::new("ready").await;
    for name in ["z.VSIX", "a.vsix", "bad.vsix", "hang.vsix", "ignored.txt"] {
        fixture.archive(name).await;
    }
    tokio::fs::create_dir_all(fixture.root.join("archives/directory.vsix"))
        .await
        .unwrap();
    #[cfg(unix)]
    tokio::fs::symlink(
        fixture.root.join("archives/a.vsix"),
        fixture.root.join("archives/link.vsix"),
    )
    .await
    .unwrap();
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    let results = status.install_results;
    assert_eq!(
        results.iter().map(|r| r.file.as_str()).collect::<Vec<_>>(),
        [
            "ttyx-language-facade-1.103.0.vsix",
            "a.vsix",
            "bad.vsix",
            "hang.vsix",
            "z.VSIX"
        ]
    );
    assert_eq!(
        results.iter().map(|r| r.ok).collect::<Vec<_>>(),
        [true, true, false, false, true]
    );
    assert!(results[3].error.as_ref().unwrap().contains("timed out"));
    assert!(!serde_json::to_string(&results)
        .unwrap()
        .contains("PRIVATE CHILD LOG"));
    let extensions = manager.inventory().await.unwrap();
    assert!(extensions.contains(&Extension {
        id: "prior.extension".into(),
        version: Some("1.0.0".into())
    }));
    assert!(extensions.contains(&Extension {
        id: "optional.extension".into(),
        version: None
    }));
    assert!(!extensions.iter().any(|e| e.id == "fake.extension"));
    let old = status.pid.unwrap();
    fixture.archive("new.vsix").await;
    let results = manager.sync().await.unwrap();
    assert!(results.iter().any(|r| r.file == "new.vsix" && r.ok));
    assert_ne!(manager.status().pid, Some(old));
    gone(old).await;
    assert!(manager
        .inventory()
        .await
        .unwrap()
        .iter()
        .any(|e| e.id == "fixture.new"));
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn discovery_noops_and_unreadable_directory() {
    let fixture = Fixture::new("ready").await;
    assert!(discover(None).await.unwrap().is_empty());
    assert!(discover(Some(&fixture.root.join("missing")))
        .await
        .unwrap()
        .is_empty());
    assert!(discover(Some(&fixture.root.join("archives")))
        .await
        .unwrap()
        .is_empty());
    assert!(discover(Some(&fixture.root.join("launcher.py")))
        .await
        .is_err());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            fixture.root.join("archives"),
            std::fs::Permissions::from_mode(0o0),
        )
        .unwrap();
        assert!(
            discover(Some(&fixture.root.join("archives")))
                .await
                .is_err(),
            "fixture requires an unprivileged test user"
        );
        std::fs::set_permissions(
            fixture.root.join("archives"),
            std::fs::Permissions::from_mode(0o700),
        )
        .unwrap();
    }
}

#[test]
fn inventory_lines_are_anchored_and_versions_optional() {
    assert!(
        inventory(b"logs only\n no.match \nlog x.y@1.0.0\ninvalid@@1.0.0\nx.y@abc\n").is_empty()
    );
    assert_eq!(
        inventory(b"x.y@1.2.3-beta.1\r\na.b\n"),
        [
            Extension {
                id: "x.y".into(),
                version: Some("1.2.3-beta.1".into())
            },
            Extension {
                id: "a.b".into(),
                version: None
            }
        ]
    );
}

#[tokio::test]
async fn crash_recovery_does_not_reinstall() {
    let fixture = Fixture::new("crash_once").await;
    fixture.archive("a.vsix").await;
    let manager = fixture.manager();
    let old = state(&manager, ServerState::Running).await.pid.unwrap();
    timeout(Duration::from_secs(5), async {
        loop {
            if manager.status().state == ServerState::Running && manager.status().pid != Some(old) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .unwrap();
    assert_eq!(manager.status().restarts, 1);
    assert_eq!(fixture.installs("archives"), 1);
    assert_eq!(fixture.installs("ttyx-facade"), 1);
    gone(old).await;
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn exhausted_recovery_stops_at_five_and_requested_restart_resets_budget() {
    let fixture = Fixture::new("exhaust").await;
    let manager = fixture.manager();
    state(&manager, ServerState::Running).await;
    let status = state(&manager, ServerState::Failed).await;
    assert_eq!(status.restarts, 5);
    assert_eq!(
        std::fs::read_to_string(fixture.root.join("data/starts")).unwrap(),
        "6"
    );
    assert!(status.last_error.unwrap().contains("exited"));
    tokio::fs::write(fixture.root.join("mode"), "ready")
        .await
        .unwrap();
    let status = manager.restart().await.unwrap();
    assert_eq!(status.state, ServerState::Running);
    assert_eq!(status.restarts, 0);
    assert!(status.last_error.is_none());
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn manager_drop_cleans_server_and_inflight_cli_groups() {
    let fixture = Fixture::new("ready").await;
    let manager = fixture.manager();
    let pid = state(&manager, ServerState::Running).await.pid.unwrap();
    drop(manager);
    gone(pid).await;
    descendants_gone(&fixture).await;
    fixture.archive("hang.vsix").await;
    let manager = fixture.manager();
    timeout(Duration::from_secs(2), async {
        while fixture
            .calls()
            .iter()
            .filter(|a| a.contains(&"--install-extension".into()))
            .count()
            == 0
        {
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    })
    .await
    .unwrap();
    manager.stop().await;
    assert!(manager.groups.lock().unwrap().pids.is_empty());
}

async fn response(
    app: &Router,
    method: &str,
    uri: &str,
    auth: Option<&str>,
    origin: Option<&str>,
) -> (StatusCode, Value) {
    respond(app, method, uri, auth, origin, "").await
}

async fn respond(
    app: &Router,
    method: &str,
    uri: &str,
    auth: Option<&str>,
    origin: Option<&str>,
    body: &str,
) -> (StatusCode, Value) {
    let mut request = HttpRequest::builder()
        .method(method)
        .uri(uri)
        .header("host", "localhost:7681");
    if let Some(auth) = auth {
        request = request.header("authorization", format!("Basic {auth}"));
    }
    if let Some(origin) = origin {
        request = request.header("origin", origin);
    }
    let response = app
        .clone()
        .oneshot(request.body(Body::from(body.to_string())).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
        .await
        .unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn stop_parks_the_supervisor_and_start_resumes_it() {
    let fixture = Fixture::new("ready").await;
    let manager = fixture.manager();
    let pid = state(&manager, ServerState::Running).await.pid.unwrap();

    let stopped = manager.stop_server().await.unwrap();
    assert_eq!(stopped.state, ServerState::Stopped);
    assert!(stopped.pid.is_none());
    assert!(stopped.base_url.is_none());
    gone(pid).await;

    // A parked supervisor neither recovers nor restarts on its own.
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert_eq!(manager.status().state, ServerState::Stopped);

    let started = manager.start().await.unwrap();
    assert_eq!(started.state, ServerState::Running);
    assert_ne!(started.pid, Some(pid));

    // Starting a running server leaves the process alone.
    assert_eq!(manager.start().await.unwrap().pid, started.pid);

    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn logs_carry_child_output_while_status_never_does() {
    let fixture = Fixture::new("fail").await;
    let manager = fixture.manager();
    state(&manager, ServerState::Failed).await;

    let lines = timeout(Duration::from_secs(5), async {
        loop {
            let lines = manager.logs(0);
            if lines
                .iter()
                .any(|line| line.text.contains("PRIVATE CHILD LOG"))
            {
                return lines;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("the child's output reached the log");
    assert!(lines.iter().any(|line| line.stream == "supervisor"));
    assert!(lines.windows(2).all(|pair| pair[0].id < pair[1].id));

    // Polling with `after` returns only what is newer.
    assert!(manager.logs(lines.last().unwrap().id).is_empty());

    assert!(!serde_json::to_string(&manager.status())
        .unwrap()
        .contains("PRIVATE CHILD LOG"));
    manager.stop().await;
}

#[tokio::test]
async fn api_disabled_base_path_auth_and_cross_origin() {
    let mut config = Config::test_default();
    config.base_path = "/mounted".into();
    config.credential = Some("user:pass".into());
    config.check_origin = true;
    let token = config.encoded_credential().unwrap();
    let app = crate::build_app(config).await.unwrap();
    for (method, path) in [
        ("GET", "status"),
        ("GET", "logs"),
        ("GET", "extensions"),
        ("POST", "extensions/sync"),
        ("POST", "restart"),
        ("POST", "start"),
        ("POST", "stop"),
    ] {
        let uri = format!("/mounted/api/vscode/{path}");
        assert_eq!(
            response(&app, method, &uri, None, None).await.0,
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            response(&app, method, &uri, Some("wrong"), None).await.0,
            StatusCode::UNAUTHORIZED
        );
        let (status, value) = response(&app, method, &uri, Some(&token), None).await;
        if path == "logs" {
            assert_eq!(status, StatusCode::OK);
            assert!(value["lines"].as_array().unwrap().is_empty());
        } else if path == "status" {
            assert_eq!(status, StatusCode::OK);
            assert_eq!(value["state"], "not_configured");
        } else {
            assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
            assert_eq!(value["error"], "vscode_not_configured");
        }
        if method == "POST" {
            assert_eq!(
                response(
                    &app,
                    method,
                    &uri,
                    Some(&token),
                    Some("https://evil.example")
                )
                .await
                .0,
                StatusCode::FORBIDDEN
            );
        }
    }
}

#[tokio::test]
async fn api_fixture_reports_starting_running_inventory_restart_and_sync() {
    let fixture = Fixture::new("delay").await;
    fixture.archive("a.vsix").await;
    fixture.archive("bad.vsix").await;
    let manager = Arc::new(fixture.manager());
    let mut config = fixture.config.clone();
    config.check_origin = true;
    let app = crate::build_app_with_manager(config, manager.clone())
        .await
        .unwrap();
    assert_eq!(
        response(&app, "GET", "/api/vscode/status", None, None)
            .await
            .1["state"],
        "starting"
    );
    let status = state(&manager, ServerState::Running).await;
    let (code, value) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["pid"], status.pid.unwrap());
    assert_eq!(value["installResults"].as_array().unwrap().len(), 3);
    assert_eq!(value["baseUrl"], status.base_url.unwrap());
    let calls = fixture.calls().len();
    for path in ["restart", "extensions/sync", "start", "stop"] {
        assert_eq!(
            response(
                &app,
                "POST",
                &format!("/api/vscode/{path}"),
                None,
                Some("https://evil.example")
            )
            .await
            .0,
            StatusCode::FORBIDDEN
        );
    }
    assert_eq!(fixture.calls().len(), calls);
    assert_eq!(manager.status().pid, status.pid);
    let (_, value) = response(&app, "GET", "/api/vscode/extensions", None, None).await;
    assert!(value["extensions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|e| e["id"] == "prior.extension"));
    let (code, value) = response(&app, "POST", "/api/vscode/restart", None, None).await;
    assert_eq!(code, StatusCode::OK);
    assert_ne!(value["pid"], status.pid.unwrap());
    fixture.archive("new.vsix").await;
    let (code, value) = response(&app, "POST", "/api/vscode/extensions/sync", None, None).await;
    assert_eq!(code, StatusCode::OK);
    assert!(value["results"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["file"] == "new.vsix" && r["ok"] == true));
    manager.stop().await;
}

#[tokio::test]
async fn api_failed_status_is_200_and_diagnostics_never_expose_logs() {
    let fixture = Fixture::new("fail").await;
    let manager = Arc::new(fixture.manager());
    let app = crate::build_app_with_manager(fixture.config.clone(), manager.clone())
        .await
        .unwrap();
    state(&manager, ServerState::Failed).await;
    let (code, value) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["state"], "failed");
    assert!(!value.to_string().contains("PRIVATE CHILD LOG"));
    let (code, value) = response(&app, "POST", "/api/vscode/restart", None, None).await;
    assert_eq!(code, StatusCode::SERVICE_UNAVAILABLE);
    assert_eq!(value["error"], "vscode_operation_failed");
    manager.stop().await;
}

#[tokio::test]
async fn gallery_mutations_are_serialized_with_a_sync_and_refused_while_stopped() {
    let fixture = Fixture::new("ready").await;
    let manager = fixture.manager();
    state(&manager, ServerState::Running).await;

    // The sync stops the server, installs and starts it again; the install
    // sent beside it waits for the channel and then runs against the new
    // server, never against one that is down.
    let (sync, install) = tokio::join!(manager.sync(), manager.install("acme.app".into(), None));
    sync.unwrap();
    let installed = install.unwrap();
    assert_eq!(installed["results"][0]["id"], "acme.app");
    let requests = fixture.gallery();
    assert_eq!(requests.len(), 1);
    assert_eq!(requests[0]["method"], "POST");
    assert_eq!(requests[0]["path"], "/gallery/install");
    let body: Value = serde_json::from_str(requests[0]["body"].as_str().unwrap()).unwrap();
    assert_eq!(
        body,
        serde_json::json!({ "id": "acme.app", "version": null })
    );
    assert_eq!(requests[0]["starts"], 2, "the install ran after the sync");

    // A parked supervisor refuses a mutation without asking the runtime.
    manager.stop_server().await.unwrap();
    let asked = fixture.gallery().len();
    let failure = manager.uninstall("acme.app".into()).await.unwrap_err();
    assert_eq!(failure.code, "vscode_operation_failed");
    assert!(
        failure.message.contains("not running"),
        "{}",
        failure.message
    );
    assert_eq!(
        fixture.gallery().len(),
        asked,
        "the runtime was never asked"
    );

    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn api_gallery_routes_are_authenticated_cross_origin_checked_and_proxied() {
    let fixture = Fixture::new("ready").await;
    let manager = Arc::new(fixture.manager());
    let mut config = fixture.config.clone();
    config.base_path = "/mounted".into();
    config.credential = Some("user:pass".into());
    config.check_origin = true;
    let token = config.encoded_credential().unwrap();
    let app = crate::build_app_with_manager(config, manager.clone())
        .await
        .unwrap();
    state(&manager, ServerState::Running).await;

    for (method, path, body) in [
        ("GET", "gallery/search?query=acme", ""),
        ("GET", "gallery/extensions/acme/app", ""),
        (
            "GET",
            "gallery/icon?path=/api/acme/app/1.0.0/file/icon.png",
            "",
        ),
        ("POST", "extensions/install", r#"{"id":"acme.app"}"#),
        ("POST", "extensions/uninstall", r#"{"id":"acme.lib"}"#),
    ] {
        let uri = format!("/mounted/api/vscode/{path}");
        assert_eq!(
            respond(&app, method, &uri, None, None, body).await.0,
            StatusCode::UNAUTHORIZED,
            "{path}"
        );
        assert_eq!(
            respond(&app, method, &uri, Some("wrong"), None, body)
                .await
                .0,
            StatusCode::UNAUTHORIZED,
            "{path}"
        );
        if method == "POST" {
            assert_eq!(
                respond(
                    &app,
                    method,
                    &uri,
                    Some(&token),
                    Some("https://evil.example"),
                    body
                )
                .await
                .0,
                StatusCode::FORBIDDEN,
                "{path}"
            );
        }
    }
    assert!(
        fixture.gallery().is_empty(),
        "no refusal reached the launcher"
    );

    let (code, status) = response(
        &app,
        "GET",
        "/mounted/api/vscode/status",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(status["galleryUrl"], crate::config::DEFAULT_GALLERY_URL);

    // An authenticated read answers what the launcher answered.
    let (code, value) = response(
        &app,
        "GET",
        "/mounted/api/vscode/gallery/search?query=acme",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["registry"], crate::config::DEFAULT_GALLERY_URL);
    assert_eq!(value["totalSize"], 0);

    let (code, value) = response(
        &app,
        "GET",
        "/mounted/api/vscode/gallery/extensions/acme/app",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["extension"]["id"], "acme.app");

    let (code, _) = response(
        &app,
        "GET",
        "/mounted/api/vscode/gallery/icon?path=/api/acme/app/1.0.0/file/icon.png",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);

    // A mutation answers the launcher's own outcome, a refusal included.
    let (code, value) = respond(
        &app,
        "POST",
        "/mounted/api/vscode/extensions/install",
        Some(&token),
        None,
        r#"{"id":"acme.app"}"#,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["results"][0]["id"], "acme.app");
    assert_eq!(value["results"][0]["ok"], true);

    let (code, value) = respond(
        &app,
        "POST",
        "/mounted/api/vscode/extensions/uninstall",
        Some(&token),
        None,
        r#"{"id":"acme.lib"}"#,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert_eq!(value["results"][0]["ok"], false);
    assert!(value["results"][0]["error"]
        .as_str()
        .unwrap()
        .contains("depends on this"));

    // A body that is not JSON keeps the envelope every route answers with.
    let (code, value) = respond(
        &app,
        "POST",
        "/mounted/api/vscode/extensions/install",
        Some(&token),
        None,
        "not json",
    )
    .await;
    assert_eq!(code, StatusCode::BAD_REQUEST);
    assert_eq!(value["error"], "gallery_bad_request");

    // The routes that were already there still answer beside the new ones.
    let (code, value) = response(
        &app,
        "GET",
        "/mounted/api/vscode/extensions",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);
    assert!(value["extensions"]
        .as_array()
        .unwrap()
        .iter()
        .any(|entry| entry["id"] == "prior.extension"));
    let (code, _) = response(
        &app,
        "POST",
        "/mounted/api/vscode/extensions/sync",
        Some(&token),
        None,
    )
    .await;
    assert_eq!(code, StatusCode::OK);

    manager.stop().await;
    descendants_gone(&fixture).await;
}

async fn server_pid(server: &crate::Server) -> u32 {
    state(&server.vscode.0, ServerState::Running)
        .await
        .pid
        .unwrap()
}

#[tokio::test]
async fn server_handle_drop_and_serve_task_abort_clean_children() {
    for abort in [false, true] {
        let fixture = Fixture::new("ready").await;
        let mut config = fixture.config.clone();
        config.interface = Some("127.0.0.1".into());
        let server = crate::start_server(config).await.unwrap();
        let pid = server_pid(&server).await;
        if abort {
            server.task.as_ref().unwrap().abort();
            assert!(server.wait().await.is_err());
        } else {
            drop(server);
        }
        gone(pid).await;
        descendants_gone(&fixture).await;
    }
}

#[tokio::test]
async fn aborted_wait_and_failed_bind_or_setup_leave_no_children() {
    let fixture = Fixture::new("ready").await;
    let server = crate::start_server(fixture.config.clone()).await.unwrap();
    let pid = server_pid(&server).await;
    let wait = tokio::spawn(server.wait());
    wait.abort();
    let _ = wait.await;
    gone(pid).await;
    descendants_gone(&fixture).await;
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let mut config = fixture.config.clone();
    config.interface = Some("127.0.0.1".into());
    config.port = listener.local_addr().unwrap().port();
    assert!(crate::start_server(config).await.is_err());
    let mut config = fixture.config.clone();
    config.engines_config = Some(fixture.root.join("missing-config.json"));
    assert!(crate::start_server(config).await.is_err());
    descendants_gone(&fixture).await;
}

#[test]
fn runtime_drop_has_process_group_backstop() {
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let fixture = runtime.block_on(Fixture::new("ready"));
    let server = runtime
        .block_on(crate::start_server(fixture.config.clone()))
        .unwrap();
    let pid = runtime.block_on(server_pid(&server));
    drop(runtime);
    let deadline = std::time::Instant::now() + Duration::from_secs(3);
    while alive(pid) && std::time::Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(10));
    }
    assert!(
        !alive(pid),
        "runtime drop must kill the process group without another runtime"
    );
    drop(server);
}

#[tokio::test]
async fn empty_inventory_and_startup_directory_noops() {
    for source in [Some("missing"), Some("archives")] {
        let mut fixture = Fixture::new("empty").await;
        fixture.config.vscode_vsix_dir = source.map(|name| fixture.root.join(name));
        let manager = fixture.manager();
        state(&manager, ServerState::Running).await;
        assert!(manager.inventory().await.unwrap().is_empty());
        // No archive is installed; only the built-in facade is.
        assert_eq!(fixture.installs("archives"), 0);
        assert_eq!(fixture.installs("ttyx-facade"), 1);
        manager.stop().await;
    }
}

#[tokio::test]
async fn fixed_port_launcher_cwd_does_not_mutate_path() {
    let mut fixture = Fixture::new("ready").await;
    let listener = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
    let port = listener.local_addr().unwrap().port();
    drop(listener);
    fixture.config.vscode_server_port = port;
    let cwd = std::env::current_dir().unwrap();
    let fixture_cwd = fixture.root.join("cwd");
    tokio::fs::create_dir_all(&fixture_cwd).await.unwrap();
    fixture.config.cwd = Some(fixture_cwd.to_string_lossy().into_owned());
    let original_path = std::env::var_os("PATH");
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    assert_eq!(status.base_url.unwrap(), format!("http://127.0.0.1:{port}"));
    assert_eq!(std::env::current_dir().unwrap(), cwd);
    assert_eq!(std::env::var_os("PATH"), original_path);
    manager.stop().await;
}

#[tokio::test]
async fn slow_readiness_does_not_block_ttyx_requests() {
    let fixture = Fixture::new("never").await;
    let manager = Arc::new(fixture.manager());
    let app = timeout(
        Duration::from_secs(1),
        crate::build_app_with_manager(fixture.config.clone(), manager.clone()),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
        response(&app, "GET", "/api/vscode/status", None, None)
            .await
            .1["state"],
        "starting"
    );
    assert_eq!(
        response(&app, "GET", "/api/sessions", None, None).await.0,
        StatusCode::OK
    );
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn api_missing_metadata_returns_inspectable_failed_status() {
    let mut fixture = Fixture::new("ready").await;
    tokio::fs::create_dir_all(fixture.root.join("vscode"))
        .await
        .unwrap();
    tokio::fs::write(fixture.root.join("vscode/server.mjs"), LAUNCHER)
        .await
        .unwrap();
    fixture.config.vscode_server = Some(fixture.root.clone());
    let manager = Arc::new(fixture.manager());
    let app = crate::build_app_with_manager(fixture.config.clone(), manager.clone())
        .await
        .unwrap();
    state(&manager, ServerState::Failed).await;
    let (code, status) = response(&app, "GET", "/api/vscode/status", None, None).await;
    assert_eq!(code, StatusCode::OK);
    assert!(status["lastError"]
        .as_str()
        .unwrap()
        .contains("package.json"));
    assert!(status["pid"].is_null());
    manager.stop().await;
}

#[tokio::test]
async fn normal_server_wait_reaps_a_running_manager() {
    let fixture = Fixture::new("ready").await;
    let manager = Arc::new(fixture.manager());
    let pid = state(&manager, ServerState::Running).await.pid.unwrap();
    let task = tokio::spawn(async { Ok(()) });
    let server = crate::Server {
        port: 0,
        task: Some(task),
        vscode: LifecycleGuard(manager),
    };
    server.wait().await.unwrap();
    gone(pid).await;
    assert!(!PathBuf::from(format!("/proc/{pid}")).exists());
    descendants_gone(&fixture).await;
}

#[test]
fn diagnostic_bounds_remove_control_characters() {
    let text = bounded(format!("{}\n\u{1b}", "a".repeat(1000)));
    assert_eq!(text.len(), ERROR_LIMIT);
    assert_eq!(
        serde_json::to_value(Extension {
            id: "a.b".into(),
            version: None
        })
        .unwrap(),
        json!({"id":"a.b"})
    );
}

#[tokio::test]
async fn the_facade_is_built_and_installed_before_user_archives() {
    let fixture = Fixture::new("ready").await;
    fixture.archive("a.vsix").await;
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    assert_eq!(
        status
            .install_results
            .iter()
            .map(|r| r.file.as_str())
            .collect::<Vec<_>>(),
        ["ttyx-language-facade-1.103.0.vsix", "a.vsix"]
    );
    assert!(status.install_results.iter().all(|r| r.ok));
    let calls = fixture.calls();
    let at = |marker: &str| {
        calls
            .iter()
            .position(|args| args.iter().any(|arg| arg.contains(marker)))
            .unwrap_or_else(|| panic!("no call mentions {marker}: {calls:?}"))
    };
    assert!(at("--write-facade") < at("--list-extensions"));
    assert!(at("--list-extensions") < at("ttyx-facade"));
    assert!(at("ttyx-facade") < at("archives/a.vsix"));
    assert!(manager.inventory().await.unwrap().contains(&Extension {
        id: "ttyx.language-facade".into(),
        version: Some("1.103.0".into())
    }));
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn an_installed_facade_of_the_built_version_is_not_reinstalled() {
    let fixture = Fixture::new("ready").await;
    fixture
        .installed(&["prior.extension@1.0.0", "ttyx.language-facade@1.103.0"])
        .await;
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    assert!(status.install_results.is_empty());
    assert_eq!(fixture.installs("ttyx-facade"), 0);
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn a_stale_facade_version_is_reinstalled() {
    let fixture = Fixture::new("ready").await;
    fixture.installed(&["ttyx.language-facade@1.0.0"]).await;
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    assert_eq!(status.install_results.len(), 1);
    assert_eq!(
        status.install_results[0].file,
        "ttyx-language-facade-1.103.0.vsix"
    );
    assert!(status.install_results[0].ok);
    let versions: Vec<_> = manager
        .inventory()
        .await
        .unwrap()
        .into_iter()
        .filter(|extension| extension.id == "ttyx.language-facade")
        .map(|extension| extension.version)
        .collect();
    assert_eq!(versions, [Some("1.103.0".to_string())]);
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn a_failing_facade_install_is_reported_without_blocking_startup() {
    let fixture = Fixture::new("facade_install_fail").await;
    fixture.archive("a.vsix").await;
    let manager = fixture.manager();
    let status = state(&manager, ServerState::Running).await;
    let results = status.install_results;
    assert_eq!(results[0].file, "ttyx-language-facade-1.103.0.vsix");
    assert!(!results[0].ok);
    assert!(results[0].error.as_ref().unwrap().contains("exited"));
    // The remaining archives still install and the server still starts.
    assert!(results.iter().any(|r| r.file == "a.vsix" && r.ok));
    assert!(status.base_url.is_some());
    manager.stop().await;
    descendants_gone(&fixture).await;
}

#[tokio::test]
async fn the_child_path_contains_the_toolchain_directories() {
    let fixture = Fixture::new("ready").await;
    let probe = fixture.root.join("probe.py");
    tokio::fs::write(&probe, "import os\nprint(os.environ['PATH'])\n")
        .await
        .unwrap();
    let base = std::env::join_paths(["/usr/bin", "/bin"]).unwrap();
    let inherited: Vec<PathBuf> = std::env::split_paths(&base).collect();
    let toolchain = crate::lsp::toolchain::toolchain_dirs();
    for dir in &toolchain {
        assert!(!inherited.contains(dir), "the base already has {dir:?}");
    }
    let groups = Arc::new(Mutex::new(process::Groups::default()));
    let mut child = process::Process::spawn_with_path(
        &fixture.config.vscode_node.clone().unwrap(),
        &probe,
        &[],
        &groups,
        Some(base.as_os_str()),
        &Logs::default(),
    )
    .unwrap();
    assert!(child.child.wait().await.unwrap().success());
    let output = child.cleanup().await;
    let entries: Vec<PathBuf> =
        std::env::split_paths(String::from_utf8_lossy(&output).trim()).collect();
    assert_eq!(entries[0], PathBuf::from("/usr/bin"));
    assert_eq!(entries[1], PathBuf::from("/bin"));
    for dir in &toolchain {
        assert!(entries.contains(dir), "{dir:?} missing from {entries:?}");
    }
}

#[test]
fn the_child_runs_in_the_package_root() {
    let package = PathBuf::from("/tmp/package");
    assert_eq!(
        process::working_directory(&package.join("server/server.mjs")),
        package.as_path()
    );
    assert_eq!(
        process::working_directory(&package.join("launcher.py")),
        package.as_path()
    );
}
