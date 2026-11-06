# Design

## Context

See `proposal.md` for motivation and `specs/resource-monitor/spec.md` for the observable contract. The server is an Axum application whose authenticated API routes are assembled in `src/lib.rs`; the React shell registers sidebar panels through `SidebarRegistry` and mounts their content through the existing dock. The current code has terminal WebSocket transport but no host resource collector or system metrics dependency.

## Goals / Non-Goals

**Goals:**

- Collect host-wide CPU, memory, process, and platform-available GPU metrics behind a narrow Rust service boundary.
- Publish normalized snapshots over an authenticated SSE endpoint with connection cleanup and bounded collection cadence.
- Render aggregate metrics and a sortable process table in a new sidebar panel, with CPU descending as the initial order.
- Preserve explicit unavailable states for unsupported or unreadable metrics.

**Non-Goals:**

- Process control, signals, priority changes, port inspection, or arbitrary PID actions.
- Historical storage, alerting, dashboards, or long-term time-series charts.
- Treating GPU support as universally available across operating systems and drivers.
- Server-side sorting or separate stream requests for each table sort choice.

## Decisions

### 1. Use a collector service with normalized DTOs

Add a resource monitor module that owns system metric sampling and converts platform/library-specific values into serializable aggregate and process DTOs. Keep Axum handlers responsible for authentication, stream construction, and error translation. This prevents frontend/API contracts from depending on a particular metrics library and gives GPU providers a stable extension point.

Using ad hoc `/proc` parsing alone was rejected because it would make the initial implementation Linux-specific and would duplicate process accounting. A direct library-only API without a service boundary was rejected because it would expose platform-specific types and make GPU fallback behavior harder to test.

### 2. Use SSE over HTTP for server-to-client snapshots

Expose a GET stream under the existing authenticated API base path using `text/event-stream`. The server samples at a bounded interval and sends named snapshot events; keepalive behavior and cancellation stop the stream when the client disconnects. SSE matches the one-way, read-only data flow and is simpler than the existing bidirectional terminal WebSocket.

Polling REST was rejected because each client would independently schedule full collection requests. A WebSocket was rejected because the monitor has no client-to-server command channel.

### 3. Make GPU collection a provider capability

Represent GPU aggregate and per-process utilization as optional metric values with an availability state. Start with the system metrics provider capabilities supported by the selected dependency and isolate additional OS/driver integrations behind the same provider boundary. The UI disables or labels GPU sorting when no comparable values exist.

Returning zero for unsupported GPUs was rejected because it would mislead users and produce incorrect sort order. Blocking the whole snapshot on GPU collection was rejected because CPU, memory, and process information remain useful without it.

### 4. Sort snapshots in the client

Send process rows once per snapshot in a stable normalized shape. The panel keeps the selected sort dimension and direction locally, starts at CPU descending, and reorders the current rows without reconnecting or requesting another snapshot. Use deterministic secondary keys such as PID when primary values tie.

Server-side sorting was rejected because it would make every UI sort change a stream/API concern and would prevent instant switching among already received rows.

### 5. Treat transport state separately from data state

The panel stores the last valid snapshot independently from connection status. On disconnect or parse/collection errors it retains valid rows, marks them stale, retries with bounded backoff, and resumes only after a valid snapshot. On first load it shows loading; an empty process list after a valid snapshot is a distinct empty state.

This avoids clearing useful diagnostics during a transient network failure and makes unavailable metrics distinguishable from zero utilization.

### 6. Register one top-level sidebar panel

Register one `resource-monitor` panel beside the existing Sessions, Files, and Search panels. Keep the overview and process table inside that panel so navigation remains compact and the stream has one lifecycle owner. Use the established app configuration and API base-path conventions rather than adding a separate frontend transport mechanism.

## Risks / Trade-offs

- **System metrics behavior differs across platforms** -> Normalize values in the collector and expose explicit unavailable states for unsupported fields.
- **Process enumeration can be expensive on busy hosts** -> Bound sample frequency, cap or paginate process records if required by the selected collector, and make truncation visible in the snapshot metadata.
- **Long-lived SSE connections consume server resources** -> Tie each stream to request cancellation, avoid per-client unbounded buffers, and emit only bounded snapshots.
- **GPU attribution may be incomplete** -> Report aggregate GPU metrics separately from per-process attribution and disable per-process GPU sorting when comparable values are unavailable.
- **Client-side sorting large snapshots can affect rendering** -> Use a stable bounded row set and targeted rendering updates; preserve the API contract if virtualization is later added.
- **A process can disappear mid-sample** -> Treat missing optional fields as unavailable and skip only records that lack a usable identity, without failing the complete snapshot.

## Migration Plan

1. Add the collector dependency and resource DTO/service tests without changing existing session or file APIs.
2. Add the authenticated SSE route and verify cancellation, authentication, snapshot normalization, and unavailable metric behavior.
3. Add the frontend stream client, panel registration, overview states, process table, and local sorting tests.
4. Verify the panel alongside the existing `add-process-port-panel` scope; keep the two panels and endpoints independent.
5. Roll back by removing the resource route, collector module, and sidebar registration; terminal, file, and process-port behavior remain unaffected.