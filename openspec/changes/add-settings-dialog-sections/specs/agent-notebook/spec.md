# Spec Delta

## MODIFIED Requirements

### Requirement: Prompt composition

Before starting a run the notebook SHALL compose its prompt from the notebook's context block, the resolved contents of any cell references in the agent cell's prompt, and the prompt text itself; the composed prompt SHALL be what the run receives, except that the server SHALL prepend the enabled-skill index defined by the agent skills capability. The notebook SHALL include the app's enabled skill ids in the run request.

#### Scenario: A reference injects another cell's output
- **WHEN** an agent cell's prompt references another cell's finalized output and the run starts
- **THEN** the run's prompt includes the referenced output's content

#### Scenario: The context block is included
- **WHEN** the notebook defines a context block and any agent cell runs
- **THEN** the run's prompt includes the context block

#### Scenario: Enabled skills travel with the run
- **WHEN** the app has enabled skills and any agent cell starts a run
- **THEN** the run request carries their ids and the engine receives the server's skill index ahead of the composed prompt
