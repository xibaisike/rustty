# Tasks

## 1. Field scaffolding

- [x] 1.1 Add `src/components/form.tsx`: `FormFieldContext` with `controlId`, `labelledBy`, `describedBy`, `invalid`, `required`, `disabled`; `useFormField()` returning the field or `null`; `joinAriaIds()` and `hasContent()` shared helpers; verify with unit tests that a control inside a field is labelled, described, and marked invalid
- [x] 1.2 Add `Form` (`<form>` in the field stack, `noValidate` on by default), `FormActions` (trailing button row), and `FormMessage` (`role="alert"`, `typography-meta`, `--error-text`, `null` for empty content); verify with unit tests covering submit, the action row, and the empty-message cases
- [x] 1.3 Implement `FormField` id derivation (`useId` or `controlId`, with `-label`/`-description`/`-message` children), label markup with the required marker, and the context value; verify that an explicit control prop still wins and that the accessible name survives a caller-supplied control id

## 2. Validation message on the controls

- [x] 2.1 Extend `Input` with `invalid` and `validationMessage`, adopting the field context for `id`, `aria-labelledby`, `aria-describedby`, `aria-invalid`, `required`, and `disabled`, and wrapping input plus message in `data-slot="input-field"` only when a message exists; verify with unit tests
- [x] 2.2 Extend `Textarea` the same way in both `simple` and compound modes, keeping the upstream `hasError` flag as a synonym for invalid and sharing one control-prop object across both branches; verify that the message lands outside the raised box and inside the scroll region's sibling
- [x] 2.3 Extend `Select`: the root adopts the field's `required`/`disabled`, the trigger takes `invalid` and `validationMessage`, marks itself invalid and described by the message, wraps itself plus the message in `data-slot="select-field"` only when a message exists, and passes only the wiring it has so Base UI's own `id`/`aria-labelledby` are never blanked out; verify that the message stays out of the popup

## 3. Public surface and workbench

- [x] 3.1 Export `Form`, `FormField`, `FormMessage`, `FormActions`, `useFormField`, and their prop types from `src/index.ts`; extend the public-entry export list and consumer fixture, and declare `src/components/form.tsx` in the provenance map as kit-authored
- [x] 3.2 Add `stories/Primitives/Form.stories.tsx` (reference field, field shapes, validation, field states, standalone messages) and validation-message stories on Input, Textarea, and Select; verify `npm run storybook:coverage` and `npm run build-storybook`
- [x] 3.3 Update the Accessibility page (labelling via `FormField`, `invalid`/`validationMessage`) and the Recipes page (the form recipe, plus "validating one field"); verify the full test suite, `npm run typecheck`, `npm run test:consumer`, and that `packages/app` still type-checks
