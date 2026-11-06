# Proposal

## Why

Every consuming app in this repo hand-wires the same form row: a `<label>` whose `htmlFor` has to match an `id` someone invented, a hint `<span>` that needs an `aria-describedby` id, an error `<p>` that needs a third id and `aria-invalid` on the control, and a colour choice for that error. The kit shipped the controls (`Input`, `Textarea`, `Select`) but left the wiring — and therefore the consistency — to each caller. Two callers already disagree: `FindBar` marks a field invalid with no message, `git-commit-box` styles its own error text.

The kit also declares one validation story in its Accessibility page (`aria-invalid aria-describedby="name-error"`) that nothing in the kit implements, so a consumer copying it has to invent the ids and the message element themselves.

## What Changes

- Add `Form`, `FormField`, `FormMessage`, and `FormActions`, plus the `useFormField` hook that exposes a field's wiring to whatever control lives inside it. `FormField` stacks label, control, hint, and message, generates the ids, sets `aria-invalid`, and joins the hint and message into the control's `aria-describedby`.
- Extend `Input`, `Textarea`, and `Select`'s trigger with `invalid` (boolean shorthand for `aria-invalid`) and `validationMessage` (renders the message below the control, and marks the control invalid and described by it). Both are optional and machine-derived: passing `validationMessage` alone is enough.
- Make those controls adopt an enclosing `FormField` automatically — id, `aria-describedby`, `aria-labelledby`, `aria-invalid`, `required`, `disabled` — so `<FormField label="Name"><Input /></FormField>` is complete. An explicit prop on the control still wins over the field.
- Keep `Textarea`'s upstream `hasError` flag working as a synonym for invalid, so existing callers do not break.

Non-goals: a validation engine or schema resolver (the kit takes the message, it does not compute it), controlled form state, and resubmission/optimistic-error plumbing. Base UI's `Field` primitives remain unused: the kit's controls are native elements, and a native `id`/`aria-*` contract is less to explain than a headless field layer.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `ui-kit`: primitives gain field scaffolding and a validation-message contract (`Form`, `FormField`, `FormMessage`, `FormActions`, `useFormField`, and the `invalid`/`validationMessage` props on `Input`, `Textarea`, `SelectTrigger`).

## Impact

- **`packages/ui-kit/src/components/form.tsx`** (new, kit-authored: no upstream counterpart), **`input.tsx`**, **`textarea.tsx`**, **`select.tsx`**.
- **`packages/ui-kit/src/index.ts`**: the public entry gains `Form`, `FormField`, `FormMessage`, `FormActions`, `useFormField` and their prop types; the entry contract test's export list and consumer fixture follow.
- **Stories**: a `Primitives/Form` page plus validation-message stories on Input, Textarea, and Select; the Accessibility and Recipes pages switch their form examples to `FormField`.
- **No change to consuming apps**: the new props are additive, and no existing primitive signature changed. `packages/app` compiles unchanged.
