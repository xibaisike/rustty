# process-port-panel Specification

## Purpose
Provide a read-only, session-scoped view of terminal processes and the TCP/UDP services listening on ports they own, so users can inspect session activity without running host inspection commands.

## Requirements

### Requirement: Session-scoped process and listener data

The system SHALL provide an authenticated read-only process inspection API that returns data grouped by terminal session. For each session, the response SHALL identify whether its PTY has started, list the PTY root process and its descendants when available, and include each process's PID, parent PID, command, state, and working directory when readable.

#### Scenario: Running session returns its process tree
- **WHEN** an authenticated client requests process data for sessions with a running PTY
- **THEN** the response contains the PTY root process and its descendants grouped under the owning session

#### Scenario: Unstarted session is represented explicitly
- **WHEN** an authenticated client requests process data for a session whose PTY has not started
- **THEN** the response marks that session as `Not started` and does not fabricate process records

#### Scenario: Process data cannot be inspected
- **WHEN** process inspection is unavailable or a process metadata field cannot be read
- **THEN** the response preserves the session entry, omits unreadable optional fields, and reports an inspection-unavailable state rather than exposing unrelated host processes

### Requirement: Listening port filtering

The system SHALL include only TCP and UDP sockets in a listening state that belong to a process in the session's process tree. Each listener SHALL identify its protocol, local address, local port, owning PID, and owning command when available. Established or transient outbound connections SHALL NOT appear.

#### Scenario: Listening TCP and UDP sockets are returned
- **WHEN** a descendant process owns TCP or UDP listening sockets
- **THEN** those listeners appear under the owning session with protocol and local endpoint details

#### Scenario: Non-listening connections are excluded
- **WHEN** a session process has established, connecting, or closed network sockets
- **THEN** those sockets are absent from the listener list

#### Scenario: Listener ownership is outside the session tree
- **WHEN** a host process listens on a port but is not the PTY root or a descendant of any listed session
- **THEN** that listener is excluded from every session response

### Requirement: Processes and Ports sections in the Info panel

The web application SHALL contribute a Processes section and a Ports section to the Info panel's section registry. The sections SHALL present the active terminal session's process tree and listening ports respectively (not a cross-session grouping), provide distinct loading, empty, `Not started`, and inspection-unavailable states within their own titled section frames, and remain read-only.

#### Scenario: Sections are contributed to the Info panel
- **WHEN** the session shell initializes with the Info panel available
- **THEN** the Info panel contains Processes and Ports sections below its Session section

#### Scenario: Sections follow the active session only
- **WHEN** the active session has a running PTY with descendants and listening sockets while other sessions also have process data
- **THEN** the Processes section shows only the active session's process tree and the Ports section only its listeners

#### Scenario: Switching the active session re-renders both sections
- **WHEN** the user activates a different terminal session
- **THEN** both sections refresh to show the newly active session's process and listener data

#### Scenario: No process or listener data exists
- **WHEN** the active session has started but has no discoverable descendants or listening sockets
- **THEN** the sections show their empty states without showing unrelated host data

### Requirement: Automatic refresh and failure retention

The Processes and Ports sections SHALL request fresh process and listener data automatically every three seconds while mounted. If a refresh fails, the sections SHALL retain the last successful result, show that the current data may be stale, and continue retrying. The sections SHALL show an initial loading state before the first successful response.

#### Scenario: Automatic refresh observes changes
- **WHEN** a process starts, exits, or opens or closes a listening socket between refreshes
- **THEN** the sections reflect the changed process and listener data on the next successful polling cycle

#### Scenario: Refresh failure retains data
- **WHEN** a scheduled refresh fails after a successful response
- **THEN** the sections keep the last successful data, indicate that live data is stale, and retry on the next three-second interval

#### Scenario: Initial request is pending
- **WHEN** the sections are opened before their first response completes
- **THEN** they display a loading state rather than an empty-data state

### Requirement: Authentication and read-only boundary

The process inspection API SHALL use the same authentication protection as the existing session API. It SHALL not accept arbitrary PIDs or provide process termination, signal delivery, port forwarding, or service-opening actions.

#### Scenario: Unauthenticated request is rejected
- **WHEN** a client requests process or listener data without satisfying configured authentication
- **THEN** the server rejects the request using the existing authentication behavior

#### Scenario: Inspection has no mutation controls
- **WHEN** a user views a process or listener in the Processes or Ports section
- **THEN** the UI provides no action that terminates, signals, forwards, or opens that process or port
