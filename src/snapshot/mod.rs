//! HTML snapshots of terminal session state: capture, render, persist.
//!
//! The visible grid (alternate-screen aware) is exported as a standalone
//! HTML document; snapshots are stored per session on disk and managed
//! through the HTTP API.

pub mod api;
pub mod capture;
pub mod deep;
pub mod html;
pub mod store;

pub use html::{render_snapshot, SnapshotKind};
pub use store::{SnapshotMeta, SnapshotStore, StoreError};

use crate::session::SessionManager;
use crate::term::ScreenSnapshot;

/// Clone the session's visible grid under the session-map lock; callers
/// build HTML after the lock is released so rendering never stalls PTY
/// feeds or broadcasts.
pub fn capture_visible(sessions: &SessionManager, name: &str) -> Option<ScreenSnapshot> {
    sessions.with(name, |s| s.term.screen_snapshot())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::term::ActiveScreen;

    #[tokio::test]
    async fn capture_visible_exports_normal_screen_content() {
        let sessions = SessionManager::new(1000, None, None);
        assert!(sessions.create("snap", 80, 24));
        sessions.with("snap", |s| s.feed(b"normal-screen-text"));

        let snapshot = capture_visible(&sessions, "snap").expect("session exists");
        assert_eq!(snapshot.active_screen, ActiveScreen::Normal);
        let html = render_snapshot(&snapshot, "snap", SnapshotKind::Full);
        assert!(html.contains("normal-screen-text"));
        assert!(html.contains(r#"<meta name="ttyx-snapshot:type" content="full">"#));
    }

    #[tokio::test]
    async fn capture_visible_exports_alternate_screen_content() {
        let sessions = SessionManager::new(1000, None, None);
        assert!(sessions.create("snap-alt", 80, 24));
        sessions.with("snap-alt", |s| {
            s.feed(b"normal-screen-text");
            // Enter the alternate screen like a full-screen app would.
            s.feed(b"\x1b[?1049h");
            s.feed(b"alt-screen-text");
        });

        let snapshot = capture_visible(&sessions, "snap-alt").expect("session exists");
        assert_eq!(snapshot.active_screen, ActiveScreen::Alternate);
        let html = render_snapshot(&snapshot, "snap-alt", SnapshotKind::Full);
        // The exported grid is the alternate buffer, not the normal screen
        // content underneath.
        assert!(html.contains("alt-screen-text"));
        assert!(!html.contains("normal-screen-text"));
    }
}
