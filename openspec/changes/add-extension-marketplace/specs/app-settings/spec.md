# Spec Delta

## ADDED Requirements

### Requirement: Extensions section offers the installed and marketplace views

The Extensions section SHALL present the installed extensions and the marketplace as two views, with the installed view active when the section opens, and SHALL keep the installed view's tabs, rows and unavailable state unchanged.

#### Scenario: Both views are offered

- **WHEN** the user opens the Extensions section
- **THEN** the section offers the installed view and the marketplace view, with the installed view active

#### Scenario: The installed view is unchanged

- **WHEN** the user switches to the installed view
- **THEN** it lists the installed extensions under the same browser and node tabs, with the same unavailable state, as before the marketplace existed

### Requirement: A marketplace row offers one action

A marketplace row SHALL show the listed extension's name, publisher, version and whether ttyx can run it, and SHALL offer exactly one action: install for an extension that is not installed, and remove for one that is. An update SHALL be offered through that same install action.

#### Scenario: A row offers install

- **WHEN** the marketplace lists an extension that is not installed
- **THEN** its row shows its name, publisher, version and whether ttyx can run it, and offers install as its only action

#### Scenario: A row offers remove

- **WHEN** the marketplace lists an extension that is installed
- **THEN** its row offers remove as its only action

#### Scenario: An update is offered as install

- **WHEN** the registry holds a newer version of an installed extension
- **THEN** its row offers the install action as an update and shows the version that would be installed

#### Scenario: A row in progress offers no second action

- **WHEN** an install or removal is in progress for a row
- **THEN** the row reports the progress and offers no further action until it finishes

### Requirement: An unavailable registry is reported in the marketplace view

When the registry cannot be reached, the marketplace view SHALL report that it is unavailable and offer a retry, and SHALL NOT present an empty gallery as though the registry had no extensions. The installed view SHALL keep listing the installed extensions.

#### Scenario: The marketplace reports the registry as unavailable

- **WHEN** the registry cannot be reached and the marketplace view is active
- **THEN** the view reports that the gallery is unavailable and offers a retry

#### Scenario: The installed view still lists

- **WHEN** the registry cannot be reached and the user switches to the installed view
- **THEN** the installed extensions are listed as the scan reports them
