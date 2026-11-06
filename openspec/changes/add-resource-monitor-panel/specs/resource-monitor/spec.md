# Spec Delta

## Purpose

Provide an authenticated, read-only view of host resource utilization and the processes consuming it, with live updates and user-selectable sorting for routine terminal-side diagnosis.

## ADDED Requirements

### Requirement: Host resource stream

The system SHALL expose an authenticated HTTP event stream that publishes periodic host resource snapshots. Each snapshot SHALL include aggregate CPU and memory utilization, process records, and GPU utilization when available; unavailable metrics SHALL be represented explicitly as unavailable rather than as zero or an inferred value.

#### Scenario: Authenticated client receives a resource snapshot
- **WHEN** an authenticated client opens the resource monitor stream
- **THEN** the server sends resource snapshots containing aggregate CPU and memory values and the current process list

#### Scenario: GPU metrics are unavailable
- **WHEN** the host or platform cannot provide GPU utilization
- **THEN** each affected GPU metric is marked unavailable and the stream remains usable for CPU, memory, and process data

#### Scenario: Unauthenticated stream request
- **WHEN** a client opens the resource monitor stream without satisfying configured authentication
- **THEN** the server rejects the request using the existing authentication behavior

### Requirement: Process resource records

Each process record SHALL identify the process PID and name or command when readable, and SHALL include CPU and memory utilization. GPU utilization SHALL be included when attributable and available. The response SHALL be read-only data and SHALL NOT expose controls or endpoints for terminating, signaling, reprioritizing, or otherwise mutating processes.

#### Scenario: Process metrics are available
- **WHEN** a process is visible to the resource collector
- **THEN** its snapshot record includes PID, display name, CPU utilization, and memory utilization

#### Scenario: Optional process metadata is unreadable
- **WHEN** a process exits or an optional metadata field cannot be read during collection
- **THEN** the snapshot keeps the process when its required identity and metrics are available and marks or omits only the unreadable optional field

#### Scenario: No mutation controls are exposed
- **WHEN** a user views a process record
- **THEN** the API and panel provide no action to kill, signal, renice, or otherwise modify the process

### Requirement: Resource monitor panel

The web application SHALL provide a Resource Monitor activity-bar panel that displays aggregate CPU, memory, and GPU utilization states, followed by a process table. The panel SHALL show loading, connected, stale, disconnected, empty, and unavailable metric states distinctly enough for the user to understand the current data quality.

#### Scenario: Panel is available
- **WHEN** the session shell initializes
- **THEN** the activity bar contains a Resource Monitor panel that can be opened independently of selecting a terminal session

#### Scenario: Live snapshot updates the panel
- **WHEN** a valid resource snapshot arrives
- **THEN** the panel updates aggregate metrics and the process table without requiring a full page reload

#### Scenario: Stream disconnects after valid data
- **WHEN** the stream disconnects after at least one valid snapshot
- **THEN** the panel retains the last successful snapshot, marks it stale or disconnected, and retries the stream

#### Scenario: No processes are returned
- **WHEN** a valid snapshot contains no process records
- **THEN** the panel shows an explicit empty-process state rather than a misleading loading state

### Requirement: Process sorting

The process table SHALL be sorted by CPU utilization descending by default. The user SHALL be able to switch sorting among every supported sortable field exposed by the snapshot, including at minimum CPU utilization, memory utilization, PID, and process name. Sorting SHALL apply to the current snapshot without requiring a new stream request.

#### Scenario: Default CPU ordering
- **WHEN** the panel receives a snapshot containing multiple processes
- **THEN** processes are displayed from highest CPU utilization to lowest CPU utilization unless the user has selected another order

#### Scenario: User changes sort dimension
- **WHEN** the user selects memory, GPU utilization, PID, or process name as the sort dimension
- **THEN** the current process rows are reordered by that dimension and the selected dimension is visibly active

#### Scenario: GPU sorting is unavailable
- **WHEN** GPU utilization is unavailable for the host or for all process records
- **THEN** GPU sorting is disabled or clearly marked unavailable and the user can continue sorting by CPU, memory, PID, or process name

### Requirement: Stream lifecycle and resilience

The resource monitor stream SHALL be bounded to the authenticated client connection, SHALL stop producing data after disconnect, and SHALL support client retry after a temporary connection or collection failure. A temporary collection failure SHALL NOT turn missing metrics into zero values or terminate unrelated terminal sessions.

#### Scenario: Client reconnects after transient failure
- **WHEN** the stream encounters a transient transport or collection failure
- **THEN** the panel retries with bounded backoff and resumes rendering when a valid snapshot arrives

#### Scenario: Client closes the panel or page
- **WHEN** the panel is unmounted or the page is closed
- **THEN** the client closes the stream and no longer processes subsequent events for that panel