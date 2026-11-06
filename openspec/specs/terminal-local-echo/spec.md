# terminal-local-echo Specification

## Purpose
Mask input→echo latency on the cell-diff terminal client by painting eligible user input locally and immediately, with authoritative screen frames confirming or superseding each prediction and a timeout-based rollback removing any prediction the server never confirms.

## Requirements

### Requirement: Immediate paint of eligible input

The client SHALL paint predicted echo for eligible input (single printable characters, including wide CJK characters) into the terminal buffer within the same input event that sends the input to the server, before any server frame for that input can arrive. Predicted cells SHALL reuse the style attributes of the cell they overwrite.

#### Scenario: Printable character paints immediately

- **WHEN** the user types a printable character at a normal-screen prompt with prediction eligible
- **THEN** the character appears in the terminal at the cursor position in the next render frame, without waiting for a server screen diff

#### Scenario: Wide character occupies two cells

- **WHEN** the user types a wide CJK character
- **THEN** two grid cells advance, with the continuation cell handled as a unit

### Requirement: Authoritative frames supersede predictions

Server screen frames SHALL remain the sole authority on screen content. Cells covered by an incoming frame SHALL be treated as confirmed; while predictions remain unconfirmed, the predicted cursor SHALL hold at the prediction tail so arriving frames cannot drag the cursor backwards mid-burst, and the frame's cursor SHALL take over once the outstanding batch is fully confirmed; on revision/generation mismatch or reset, outstanding prediction state SHALL be discarded.

#### Scenario: Frame confirms prediction

- **WHEN** a screen diff arrives covering the predicted cell whose content matches the server's echo
- **THEN** the prediction's undo entry is dropped and no rollback occurs for that cell

#### Scenario: Frame overrides misprediction

- **WHEN** a screen diff arrives whose covered cells differ from the predicted content
- **THEN** the rendered content after the apply equals the frame content exactly

#### Scenario: Burst continuity while frames catch up

- **WHEN** a frame confirms only a prefix of the outstanding predictions and further input has already been predicted
- **THEN** later predicted characters stay painted at their positions and the cursor holds at the prediction tail until the batch is fully confirmed

### Requirement: Rollback of unconfirmed predictions

Any predicted mutation not confirmed by a frame within the configured timeout (default 200 ms) SHALL be rolled back to the pre-prediction buffer content and cursor, and the affected rows SHALL be repainted.

#### Scenario: Echo-off prompt leaves no ghost

- **WHEN** the user types characters at a prompt that never echoes them (e.g. a password prompt) and no frame confirms the predictions
- **THEN** after the timeout the predicted characters are removed and the pre-prediction content is restored

### Requirement: Prediction gating

Prediction SHALL occur only when the client has established frame context and the latest frame context reports the normal active screen, no mouse tracking, insert mode off, and known geometry. The client SHALL NOT predict escape-sequence input, control characters, Enter, Tab, input delivered as binary, or single input events longer than 32 characters. Backspace prediction SHALL NOT move before the position at which the current prediction batch began, and a wrap that would scroll the screen SHALL abort prediction for that character.

#### Scenario: Alternate screen disables prediction

- **WHEN** the latest frame context reports the alternate screen (e.g. vim, htop)
- **THEN** typed input produces no local paint and appears only via server frames

#### Scenario: Mouse-tracking application disables prediction

- **WHEN** the latest frame context reports a non-zero mouse tracking mode
- **THEN** typed input produces no local paint

#### Scenario: Paste is never predicted

- **WHEN** a paste delivers a long input event (longer than 32 characters, or bracketed-paste escape envelopes)
- **THEN** no local prediction is painted for that event

#### Scenario: Backspace stops at batch start

- **WHEN** the user backspaces more times than characters predicted since the batch began
- **THEN** prediction never erases content that existed before the batch

### Requirement: Configurability

The feature SHALL be controlled by a `localEcho` client option (default enabled for cell-diff clients, inert for legacy raw-output clients) and a `localEchoTimeoutMs` option (default 200), settable through the same preferences and URL-query mechanisms as existing client options.

#### Scenario: Feature disabled

- **WHEN** `localEcho` is false
- **THEN** no predictions are painted and rendering is identical to the pre-change behavior

#### Scenario: Custom timeout

- **WHEN** `localEchoTimeoutMs` is set to 500
- **THEN** unconfirmed predictions roll back after 500 ms instead of 200 ms
