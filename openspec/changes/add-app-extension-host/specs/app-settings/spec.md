# Spec Delta

## ADDED Requirements

### Requirement: Extensions section lists installed extensions by kind

The Settings dialog SHALL present an Extensions section that lists the installed extensions under a browser tab and a node tab. The list SHALL come from the same scan the extension hosts were initialized with. Each row SHALL show the extension's name or identifier, its publisher, its version and the kind it resolves to.

#### Scenario: Installed extensions are listed by kind

- **WHEN** the user opens the Extensions section
- **THEN** the browser tab lists the extensions resolved to the worker kind and the node tab lists the extensions resolved to the node kind

#### Scenario: The list matches what is hosted

- **WHEN** extension hosts are running
- **THEN** the section lists exactly the extensions those hosts were initialized with

#### Scenario: An extension that is not hosted says why

- **WHEN** an installed extension resolves to no kind
- **THEN** the section shows it with the reason it is not hosted

#### Scenario: The scan is unavailable

- **WHEN** the scan cannot be obtained
- **THEN** the section reports that the list is unavailable and does not present an empty list as though no extensions were installed
