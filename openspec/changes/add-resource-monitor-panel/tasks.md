# Tasks

## 1. Resource Collection

- [ ] 1.1 Add the system metrics dependency and define normalized aggregate, process, GPU, availability, and snapshot DTOs; verify the Rust package compiles and serialization tests cover available and unavailable metric values.
- [ ] 1.2 Implement the resource collector service with bounded sampling, CPU and memory utilization, process identity/metrics, deterministic tie-break fields, and explicit handling for processes that disappear during collection; verify unit tests cover required fields and partial metadata failure.
- [ ] 1.3 Add a GPU provider boundary and the platform-supported provider implementation or unavailable fallback; verify GPU values are never substituted with zero when unsupported and provider tests cover unavailable states.

## 2. Authenticated HTTP Stream

- [ ] 2.1 Add the authenticated SSE route under the existing API base path and emit normalized resource snapshot events at the configured bounded cadence; verify route tests receive `text/event-stream` data with CPU, memory, and process records.
- [ ] 2.2 Tie collection and event production to request cancellation, keep stream buffers bounded, and handle transient collection failures without affecting terminal sessions; verify disconnect tests stop the stream and failure tests preserve valid snapshot behavior.
- [ ] 2.3 Verify authentication and read-only boundaries for the stream; verify unauthenticated requests are rejected and no process mutation endpoint or command is introduced.

## 3. Resource Monitor Panel

- [ ] 3.1 Add the frontend stream client and Resource Monitor sidebar registration using the existing app configuration and panel registry; verify the activity bar exposes the panel independently of an active terminal session.
- [ ] 3.2 Build the aggregate CPU, memory, and GPU overview with loading, connected, stale, disconnected, empty, and unavailable states; verify component tests distinguish unavailable metrics from zero utilization.
- [ ] 3.3 Build the process table with CPU descending as the default order and deterministic secondary ordering; verify rendering tests show the highest CPU process first.
- [ ] 3.4 Add client-side sorting for CPU, memory, GPU when available, PID, and process name without reconnecting the stream; verify sort interaction tests reorder the current rows and disable or label GPU sorting when unavailable.
- [ ] 3.5 Retain the last valid snapshot during disconnects or parse errors, retry with bounded backoff, and close the stream on unmount; verify lifecycle tests cover reconnect, stale data, and cleanup.

## 4. Integration Verification

- [ ] 4.1 Add backend and frontend coverage for resource monitor behavior without changing `add-process-port-panel`; verify both capabilities remain independently routable and renderable.
- [ ] 4.2 Run the focused Rust and frontend test suites plus strict OpenSpec validation; verify all Resource Monitor scenarios pass and the change is ready for `/opsx-apply`.