# Spec Delta

## MODIFIED Requirements

### Requirement: Welcome overlay

Before the center holds a tab the center SHALL show the welcome overlay; the first tab homed in the center — a started terminal or a moved file or diff tab — SHALL replace it, and the overlay SHALL return when no tab remains in the center. The overlay SHALL let the user start a session in a project, naming the active project by default and letting the user choose another registered project, and SHALL create that session with its working directory at the chosen project's root.

#### Scenario: Fresh start shows the welcome overlay

- **WHEN** the app starts with no tab homed in the center
- **THEN** the center shows the welcome overlay

#### Scenario: Closing the last terminal brings it back

- **WHEN** the user closes the center's last tab
- **THEN** the welcome overlay returns

#### Scenario: A moved file dismisses the overlay

- **WHEN** the center shows the welcome overlay and the user drops a file tab onto the center
- **THEN** the overlay leaves and the editor pane shows

#### Scenario: The overlay starts a session in the active project

- **WHEN** the user starts a session from the welcome overlay without choosing a project
- **THEN** the session is created in the active project with its working directory at that project's root

#### Scenario: The overlay starts a session in a chosen project

- **WHEN** the user chooses another registered project and starts a session
- **THEN** the session is created in that project with its working directory at that project's root, and the active project is unchanged

#### Scenario: The offline overlay offers no session form

- **WHEN** the server is unavailable and the center shows the welcome overlay
- **THEN** the overlay names starting the server as its action and offers no session form
