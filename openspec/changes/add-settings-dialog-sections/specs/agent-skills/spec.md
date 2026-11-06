# Spec Delta

## Purpose

Lets the app discover the agent skills installed on the machine, present them safely, and let the user choose which ones each agent run should advertise, without exposing host paths or skill contents to the browser.

## ADDED Requirements

### Requirement: Skill roots

The skill roots SHALL be, in order: project `.agents/skills`, `.claude/skills`, and `.pi/skills` beneath the workspace root, then user `.agents/skills`, `.claude/skills`, and `.pi/agent/skills` beneath the server user's home. Skills outside these roots SHALL be ignored, and a root that does not exist SHALL be skipped without failing discovery.

#### Scenario: Project and user skills are listed
- **WHEN** the workspace contains `.pi/skills/openspec-propose` and the home directory contains `.agents/skills/impeccable`
- **THEN** the listing includes both, labeled as project and user respectively

#### Scenario: User Claude skills are listed
- **WHEN** the home directory contains `.claude/skills/impeccable`
- **THEN** the listing includes it as a user skill

#### Scenario: Missing roots are not errors
- **WHEN** a known skills root does not exist
- **THEN** discovery skips it and the remaining roots are listed

#### Scenario: Workspace without a root
- **WHEN** the server has no workspace root configured
- **THEN** project roots contribute nothing and user skills are still listed

#### Scenario: Unknown root is ignored
- **WHEN** a `SKILL.md` exists under a directory that is not a skill root
- **THEN** it does not appear in the listing

### Requirement: Skill discovery

A skill SHALL be a direct child directory of a skill root containing a readable `SKILL.md`. Discovery SHALL be read-only, SHALL deduplicate by skill id, and SHALL order results by the root order, each root alphabetically by skill name.

#### Scenario: Directory without a manifest is ignored
- **WHEN** a skills root contains a directory with no `SKILL.md`
- **THEN** that directory does not appear in the listing

#### Scenario: Results follow root order
- **WHEN** a project root and a user root each contain one skill
- **THEN** the project skill is listed before the user skill

### Requirement: Sanitized skill listing

The listing SHALL return, per skill, an opaque id, its display name, a description, a source label, and a root label. The id SHALL be stable across server restarts and SHALL NOT contain an absolute path. Names SHALL be at most 120 characters, descriptions at most 280 characters, with control characters removed and truncation marked with an ellipsis. No discovery HTTP response SHALL contain a host filesystem path or the body of a `SKILL.md`.

#### Scenario: Names and descriptions are bounded
- **WHEN** a `SKILL.md` declares a description longer than 280 characters
- **THEN** the listing returns a truncated description ending in an ellipsis

#### Scenario: No host paths are exposed
- **WHEN** a client lists skills
- **THEN** every entry contains only its id, name, description, source, and root label

#### Scenario: Malformed frontmatter falls back
- **WHEN** a `SKILL.md` has no parseable name
- **THEN** the skill is listed using its directory name and an empty description

#### Scenario: Unreadable manifest is skipped
- **WHEN** a `SKILL.md` cannot be read as UTF-8
- **THEN** that skill is omitted without failing the rest of the listing

### Requirement: Per-device enabled skills

The Skills section SHALL let the user enable or disable each discovered skill, applying the change immediately and persisting the enabled ids for the current device. The app SHALL include, in every agent run it starts, the enabled ids that the current listing contains. Enabling an id twice SHALL be idempotent. Stored ids that no longer match a discovered skill SHALL be ignored and dropped the next time the enabled set is written. A reset SHALL clear the enabled set.

#### Scenario: Toggle persists
- **WHEN** the user enables a skill and reloads the app
- **THEN** the skill is still enabled and a run started afterward carries its id

#### Scenario: Stale id is dropped
- **WHEN** an enabled skill's directory is removed from the machine
- **THEN** it no longer appears as enabled and the stored set is pruned on the next change

#### Scenario: Reset clears the set
- **WHEN** the user activates the Skills section's reset
- **THEN** no skill is enabled and subsequent runs carry no skill ids

#### Scenario: Discovery unavailable
- **WHEN** the skills listing request fails
- **THEN** the section shows an inline error with retry and leaves the enabled set unchanged

### Requirement: Skill-aware agent runs

An agent run request MAY carry a list of skill ids. The server SHALL resolve them against a discovery performed for that request and SHALL reject the request before spawning when an id does not resolve, including an id whose directory or manifest disappeared. It SHALL prepend a bounded skills index to the run prompt, ahead of the composed prompt, and SHALL leave the composed prompt otherwise unchanged.

#### Scenario: Enabled skills are advertised
- **WHEN** a run carries ids for two discovered skills
- **THEN** the engine's input begins with an index naming both skills with their descriptions and manifest paths

#### Scenario: Anonymous run is unchanged
- **WHEN** a run carries no skill ids
- **THEN** the engine receives exactly the composed prompt with no index block

#### Scenario: Unknown id is rejected
- **WHEN** a run carries an id that discovery does not know
- **THEN** the request is rejected with an error naming the id and nothing is spawned

#### Scenario: Vanished skill is rejected
- **WHEN** a run names a skill whose `SKILL.md` was removed after the listing was fetched
- **THEN** the request is rejected with an error naming that id and nothing is spawned

### Requirement: Bounded skills index

The skills index SHALL contain at most 20 entries and at most 4096 bytes in total, one line per entry, with any description or name newlines collapsed to spaces. When the enabled set exceeds either bound, the index SHALL include as many leading entries as fit and end with a line stating that further skills were omitted. The index SHALL be built only from discovery data and the manifest paths resolved by the server.

#### Scenario: Too many skills
- **WHEN** a run carries 30 valid skill ids
- **THEN** the index contains 20 entries and a final omission notice

#### Scenario: Oversized text is bounded
- **WHEN** the entries' combined text exceeds 4096 bytes
- **THEN** the index is cut at a line boundary within the budget and ends with an omission notice

#### Scenario: Line structure is preserved
- **WHEN** a skill description contains newlines
- **THEN** it appears on one index line with the newlines replaced by spaces
