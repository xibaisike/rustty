# Tasks

Groups 1–2 are backend-only and independent. Group 3 depends on `add-right-panel` (it registers into the `InfoSectionRegistry` built by task 4.5 there); implement it only after that change lands.

## 1. Session Process Ownership

- [x] 1.1 Retain the PTY root PID in session state when lazy spawn succeeds and clear or invalidate it when the process exits; verify existing session and PTY tests still pass.
- [x] 1.2 Add Linux process-tree collection rooted only at retained session PIDs, including PID, PPID, command, state, cwd, and start-identity checks; verify unit tests exclude unrelated host processes and tolerate processes exiting during collection.

## 2. Listener Inspection API

- [x] 2.1 Add socket-inode discovery and TCP/UDP table parsing for session-owned processes, including TCP LISTEN and locally bound UDP sockets; verify unit tests cover IPv4, IPv6, listener filtering, deduplication, and invalid `/proc` entries.
- [x] 2.2 Add the authenticated all-session process snapshot endpoint with explicit not-started and inspection-unavailable states; verify API tests cover response shape, session confinement, and configured authentication.

## 3. Info Panel Processes/Ports Sections

- [x] 3.1 Register `processes` and `ports` sections via the `InfoSectionRegistry` from `add-right-panel`; verify both sections render inside the Info panel below the Session section, each in its own titled frame.
- [x] 3.2 Render the active session's process tree in the Processes section and its listening ports in the Ports section by selecting the active session's group from the all-session snapshot; verify component tests cover following the active session on switch, plus loading, empty, not-started, and inspection-unavailable states.
- [x] 3.3 Implement three-second polling while mounted with cleanup, stale-response protection, last-successful-data retention, and a visible refresh-error state inside each section; verify frontend tests cover initial load, successful refresh, and failed refresh retention.
- [x] 3.4 Confirm no mutation, navigation, termination, forwarding, or open-in-browser actions exist in either section; verify component tests assert the read-only boundary.

## 4. Integration Verification

- [x] 4.1 Add end-to-end coverage that starts a session process, observes its process record, and confirms a listening TCP/UDP socket appears only under that session, including via the Info panel's Ports section when it is the active session; verify with the repository's Rust and frontend test commands.
- [x] 4.2 Run OpenSpec validation in strict mode and the focused Rust and app test suites; verify the change is ready for `/opsx-apply` with no implementation files modified during exploration.