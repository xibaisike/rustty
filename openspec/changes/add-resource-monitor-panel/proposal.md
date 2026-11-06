# Proposal

## Why

ttyx currently has no compact way to understand host-wide resource pressure or identify which processes are consuming it. A read-only Resource Monitor panel, modeled after `top`, will make CPU, memory, and available GPU utilization visible without requiring users to leave the terminal UI.

## What Changes

- Add an authenticated HTTP stream that publishes host resource snapshots and process metrics.
- Show aggregate CPU, memory, and GPU utilization when the platform exposes those metrics; represent unavailable GPU data explicitly.
- Add a Resource Monitor activity-bar panel with an overview section and a process table.
- Sort processes by CPU utilization by default and allow users to switch among supported dimensions such as memory, GPU utilization, PID, and process name.
- Keep the feature read-only: no kill, signal, renice, port forwarding, or other process mutation controls.
- Handle stream startup, disconnect, retry, stale data, and empty-process states in the panel.

## Capabilities

### New Capabilities

- `resource-monitor`: Provide an authenticated, read-only host resource stream and a sortable Resource Monitor panel.

### Modified Capabilities

None.

## Impact

- Rust gains a resource collection service, normalized process/resource DTOs, and an authenticated SSE endpoint mounted alongside the existing API routes.
- A system metrics dependency and platform-specific GPU provider boundary may be added; unsupported metrics remain unavailable rather than fabricated.
- The React session shell gains a Resource Monitor sidebar panel, stream client, resource overview, sortable process table, and connection/error states.
- Tests must cover metric normalization, default and alternate sorting, unavailable GPU data, authentication, stream lifecycle, and panel rendering states.