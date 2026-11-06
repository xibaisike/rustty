use std::{
    sync::{mpsc, Mutex},
    thread,
    time::Duration,
};

/// How long a start may take before the command reports failure: building the
/// app opens the git/file services, so it is not instant.
const START_TIMEOUT: Duration = Duration::from_secs(15);

/// The server runs on its own thread with its own runtime so the UI never
/// blocks on a bind. Dropping the runtime closes the listener and every PTY
/// session — a graceful shutdown would wait on open terminal sockets forever.
struct DesktopServer {
    stop: tokio::sync::oneshot::Sender<()>,
    thread: thread::JoinHandle<()>,
    port: u16,
}

/// The desktop shell's server lifecycle. One server at a time; the port is the
/// one it actually bound (config port `0` would still report the ephemeral one).
#[derive(Default)]
pub struct ServerManager {
    current: Mutex<Option<DesktopServer>>,
}

impl ServerManager {
    pub fn status(&self) -> Option<u16> {
        self.current
            .lock()
            .ok()
            .and_then(|guard| guard.as_ref().map(|server| server.port))
    }

    pub fn start(&self, config: tty_rust::Config) -> Result<u16, String> {
        let mut current = self
            .current
            .lock()
            .map_err(|_| "server state is unavailable".to_string())?;
        if let Some(server) = current.as_ref() {
            return Ok(server.port);
        }

        let requested = config.port;
        let (ready_tx, ready_rx) = mpsc::channel::<Result<u16, String>>();
        let (stop_tx, stop_rx) = tokio::sync::oneshot::channel::<()>();

        let thread = thread::spawn(move || {
            let runtime = match tokio::runtime::Builder::new_multi_thread()
                .enable_all()
                .build()
            {
                Ok(runtime) => runtime,
                Err(error) => {
                    let _ = ready_tx.send(Err(format!("server runtime: {error}")));
                    return;
                }
            };

            runtime.block_on(async move {
                match tty_rust::start_server(config).await {
                    Ok(server) => {
                        let _ = ready_tx.send(Ok(server.port()));
                        let _ = stop_rx.await;
                    }
                    Err(error) => {
                        let _ = ready_tx.send(Err(error.to_string()));
                    }
                }
            });

            runtime.shutdown_timeout(Duration::from_millis(500));
        });

        match ready_rx.recv_timeout(START_TIMEOUT) {
            Ok(Ok(port)) => {
                *current = Some(DesktopServer {
                    stop: stop_tx,
                    thread,
                    port,
                });
                Ok(port)
            }
            // The thread already sent its verdict and is exiting; dropping
            // `stop_tx` only makes the (unreached) wait resolve immediately.
            Ok(Err(error)) => {
                let _ = thread.join();
                Err(error)
            }
            Err(_) => Err(format!(
                "server did not start on port {requested} within {}s",
                START_TIMEOUT.as_secs()
            )),
        }
    }

    pub fn stop(&self) -> Result<(), String> {
        let running = self
            .current
            .lock()
            .map_err(|_| "server state is unavailable".to_string())?
            .take();

        if let Some(running) = running {
            let _ = running.stop.send(());
            let _ = running.thread.join();
        }

        Ok(())
    }
}
