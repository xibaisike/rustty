# Spec Delta

## ADDED Requirements

### Requirement: Session log stream

While a session is live, the bridge SHALL forward the child's stderr to the client as `log` control frames — envelopes carrying `type: "log"` and no `jsonrpc` key — in bounded chunks. Log frames SHALL NOT reorder, merge, or delay JSON-RPC frames, and the exit frame SHALL still carry its bounded stderr tail before the socket closes.

#### Scenario: Stderr reaches the client while the child runs

- **WHEN** a running child writes to stderr
- **THEN** the client receives log frames carrying that output before the child exits

#### Scenario: Log frames stay bounded

- **WHEN** a child writes a large burst to stderr
- **THEN** each frame carries a bounded chunk and the session never buffers the whole stream

#### Scenario: Exit reporting is unchanged

- **WHEN** the child exits
- **THEN** the client still receives the exit frame with its bounded tail and the socket closes

#### Scenario: JSON-RPC frames keep their order

- **WHEN** the child writes to stdout and stderr interleaved
- **THEN** every JSON-RPC message still arrives as exactly one frame, in order

#### Scenario: An extension-hosted session emits no stderr frames

- **WHEN** a session is served by the extension host instead of a spawned child
- **THEN** no stderr log frames are sent and the session's end is still reported through the exit frame
