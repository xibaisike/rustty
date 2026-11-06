# Spec Delta

## ADDED Requirements

### Requirement: Form Field Scaffolding

The kit SHALL provide `FormField`, which renders a control's label, hint, and validation message and generates the ids that connect them, plus `Form`, `FormActions`, and `FormMessage` for the surrounding form, its action row, and a standalone message.

#### Scenario: A label, a hint, and an error are wired together
- **WHEN** a control is nested in a `FormField` that has a label, a description, and an error
- **THEN** the control is labelled by the field's label, its `aria-describedby` names the description and the message, and it is marked `aria-invalid`

#### Scenario: A valid field is quiet
- **WHEN** a `FormField` has no error
- **THEN** its control is not marked invalid, no message is rendered, and the description alone remains in `aria-describedby`

#### Scenario: Invalidity is announced without a message
- **WHEN** a field is marked invalid while its message is shown outside the field
- **THEN** the control is still announced as invalid and no empty message element is rendered

#### Scenario: The form turns native bubbles off
- **WHEN** a `Form` renders
- **THEN** native validation bubbles are off by default so the field's own message is what the user sees, and a caller can turn them back on

#### Scenario: The message is announced
- **WHEN** a validation message appears after a submit attempt
- **THEN** it is announced to assistive technology without moving focus

### Requirement: Field Wiring Inheritance

A control nested in a `FormField` SHALL adopt the field's control id, `aria-labelledby`, `aria-describedby`, `aria-invalid`, `required`, and `disabled` without further props. An explicit prop on the control SHALL take precedence over the field's value, and the kit SHALL expose the same wiring through a hook for a consumer's own control.

#### Scenario: Required and disabled travel through the field
- **WHEN** a `FormField` is marked required or disabled
- **THEN** the control is `required` or `disabled`, and the required state is visible in the label without being read as part of the field's name

#### Scenario: An explicit control prop wins
- **WHEN** a control inside a `FormField` sets its own id, `required`, or `disabled`
- **THEN** the control's own value applies and its accessible name still comes from the field's label

#### Scenario: A custom control opts in
- **WHEN** a consumer's own control calls the field hook and reads the control id and description ids
- **THEN** the label names it and its hint and message are announced with it

### Requirement: Field Validation Messages

The kit's text input, textarea, and select trigger SHALL accept an invalid flag and a validation message. A message SHALL mark the control `aria-invalid`, be named by the control's `aria-describedby`, and render outside the control's own chrome. An absent or empty message SHALL render nothing and leave the control's markup unchanged.

#### Scenario: A message marks its control
- **WHEN** a text input, a textarea, or a select trigger is given a validation message
- **THEN** the control is marked invalid, its `aria-describedby` includes the message, and the message renders below the control's edge

#### Scenario: No message, no change
- **WHEN** a control is given an empty or absent message
- **THEN** no message element renders and the control's existing markup and layout are unchanged

#### Scenario: Consumer descriptions are preserved
- **WHEN** a control already has an `aria-describedby` and is then given a validation message
- **THEN** both the caller's description and the message are referenced

#### Scenario: The textarea's upstream error flag still reads as invalid
- **WHEN** a textarea is rendered with the upstream `hasError` flag
- **THEN** it is marked invalid exactly as the new invalid flag would

#### Scenario: The select keeps its own name and popup
- **WHEN** a select trigger with a validation message is opened
- **THEN** the message stays with the trigger rather than inside the popup, and the trigger's own accessible name and Base UI wiring are unchanged
