# Spec Delta

## Purpose
The notebook document surface where every agent is a cell: notebook-level engine configuration shared by all cells, agent cells that run and stream, markdown output cells organized by an agent/subagent header hierarchy with outline navigation, prompt composition from a context block and cell references, and markdown-first persistence that survives mid-run reloads.

## ADDED Requirements

### Requirement: Notebook document and cells
A notebook SHALL be an ordered list of cells of two kinds: agent cells (prompt text, run controls, run status, engine session reference) and markdown cells (free text, or a materialized run output). The notebook SHALL support adding, deleting, and drag-reordering cells, and SHALL restore its identity, cells, and order from its persisted document on reload.

#### Scenario: A completed run materializes an output cell
- **WHEN** an agent cell's run completes
- **THEN** a markdown cell with the run's finalized output is appended after the agent cell

#### Scenario: Reordering cells
- **WHEN** the user drags a cell to a new position
- **THEN** the notebook shows the new order and persists it

### Requirement: Notebook-level engine configuration
A notebook SHALL be configured once with its engine binding — engine name, model identifier, and key reference — and every agent cell SHALL run under that configuration. The persisted document SHALL store the key reference only, never a secret value.

#### Scenario: Config applies to every cell
- **WHEN** the user changes the notebook's model and then runs any agent cell
- **THEN** the run request carries the new model

#### Scenario: The document never contains secrets
- **WHEN** the notebook document is persisted and reopened
- **THEN** it carries the key reference and no secret value appears anywhere in the file

### Requirement: Run execution and streaming output
Running an agent cell SHALL start one run under the notebook configuration, show live status on the cell, and stream the run's events into a markdown output view that grows during the run: agent messages as body text under the agent's top-level header, tool calls as collapsible blocks. Streaming updates SHALL be coalesced per animation frame rather than applied per event. Cancelling SHALL kill the run and mark the partial output cancelled.

#### Scenario: Output streams into the cell
- **WHEN** a run emits message chunks
- **THEN** the output view appends them under the agent header without a full re-render per chunk

#### Scenario: Cancelling a run
- **WHEN** the user cancels a running cell
- **THEN** the run is killed server-side and its output shows the cancelled state with the text streamed so far

### Requirement: Subagent header hierarchy
Subagent events SHALL materialize as header sections nested under the parent agent's header within the run's output, and the notebook SHALL provide an outline view of the resulting header tree that navigates to its section.

#### Scenario: A subagent appears under its parent
- **WHEN** a run reports a subagent under its parent agent
- **THEN** the output shows the subagent's section nested under the parent agent's header

#### Scenario: Outline navigates
- **WHEN** the user activates an outline entry
- **THEN** the notebook scrolls that entry's header section into view

### Requirement: Prompt composition
Before starting a run the notebook SHALL compose its prompt from the notebook's context block, the resolved contents of any cell references in the agent cell's prompt, and the prompt text itself; the composed prompt SHALL be what the run receives.

#### Scenario: A reference injects another cell's output
- **WHEN** an agent cell's prompt references another cell's finalized output and the run starts
- **THEN** the run's prompt includes the referenced output's content

#### Scenario: The context block is included
- **WHEN** the notebook defines a context block and any agent cell runs
- **THEN** the run's prompt includes the context block

### Requirement: Persistent cell agent sessions
Each agent cell SHALL record the engine session identifier reported by its runs' start events, and re-running the cell SHALL request resuming that session so the cell behaves as one continuing agent. Runs SHALL execute with the working directory pinned to the notebook's workspace root.

#### Scenario: Re-running resumes the session
- **WHEN** an agent cell with a completed run is run again
- **THEN** the run request carries the cell's recorded session identifier

#### Scenario: Server restart marks the run interrupted
- **WHEN** the notebook reopens after a server restart with a cell whose run never completed
- **THEN** the cell shows an interrupted state and its session identifier remains available for a resuming re-run

### Requirement: Mid-run reload recovery
Opening a notebook whose agent cell has a live run SHALL reattach to that run: event processing resumes from the byte length of the run's persisted sidecar, the cell's output rebuilds from persisted events plus the replayed tail, and streaming continues to completion. The finalized output SHALL contain no gap and no duplication.

#### Scenario: Reload mid-run continues seamlessly
- **WHEN** the browser reloads while a cell's run is streaming and the notebook reopens
- **THEN** the cell shows a reconnecting state, catches up from the persisted offset, and streams to completion with no gap or duplication in the finalized output

#### Scenario: The run finished while disconnected
- **WHEN** the browser reloads and the run exits before reattachment
- **THEN** the notebook replays the remaining events, reports the run's exit, and finalizes the output

### Requirement: Markdown-first persistence
A notebook SHALL persist through the workspace file API as a markdown document — frontmatter for configuration, cell order, and session references; prompts and finalized outputs as body — plus one raw event sidecar per run storing the bytes exactly as received. Editing a finalized output cell SHALL be preserved and decoupled from runs: re-running an agent cell SHALL append a new output and never overwrite a hand edit.

#### Scenario: Round-trip
- **WHEN** a notebook with completed runs is persisted and reopened
- **THEN** its cells, configuration references, session identifiers, and finalized outputs restore

#### Scenario: Hand edits survive re-runs
- **WHEN** the user edits a finalized markdown output cell and then re-runs its agent cell
- **THEN** the edit remains and the new run's output is appended as a new section

#### Scenario: The sidecar stores raw bytes
- **WHEN** a run streams events to the client
- **THEN** the run's sidecar contains exactly the bytes received for that run
