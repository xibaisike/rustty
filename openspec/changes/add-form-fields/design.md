# Design

## The kit owns the wiring, not the message

The kit does not know what is valid. It knows what a valid field *looks* like and what it must expose to assistive technology. So the contract stays "you tell me the message, I make it reachable": `error` on `FormField`, `validationMessage` on a bare control, and `invalid` when there is no message to show (the message lives somewhere the control cannot reach, e.g. a toolbar banner).

This is why `invalid` and `aria-invalid` both exist. `aria-invalid` is the platform attribute and stays supported (it is a pass-through on every control), but it is a `boolean | "true" | "false" | "grammar" | "spelling"` — awkward to write and easy to forget when a message appears. `invalid` is the boolean shorthand the kit's own stories and fields use, and `aria-invalid` wins when a caller passes both.

## Native controls plus a kit context, not Base UI `Field`

`@base-ui/react` ships `Field`/`FieldRoot`/`FieldControl`/`FieldError`/`FieldDescription`, and the kit's other primitives are styled wrappers over headless behaviour. Form fields are the case where the headless layer buys little: the controls are native `<input>`/`<textarea>`/`<button>`, so label association, `required`, `disabled`, and `aria-describedby` are plain attributes. A kit-level `FormFieldContext` gives the same "the control inherits the field's wiring" ergonomics in a fraction of the surface area, keeps `Select`'s trigger a genuine native button under Base UI's own root, and means a consumer's custom control can opt in with one hook call instead of adopting a field part they do not control.

`Form`'s `noValidate` defaults to `true`. The kit's message is the one the user should see; a native bubble in the browser's own styling would contradict it. A caller who wants native validation passes `noValidate={false}`.

## Id ownership and the label association

`FormField` generates one id (`useId`, or `controlId`) and derives `${id}-label`, `${id}-description`, `${id}-message` from it. The label gets both `htmlFor={id}` (so clicking it focuses the control) and an `id` of its own; the controls adopt the field's id **and** set `aria-labelledby` to the label id.

Both, because ids can disagree: a consumer that puts an `id` on its own `<Input>` inside a `FormField` would otherwise leave the label pointing at nothing. `aria-labelledby` names the control even then. The alternative — silently swallowing the caller's `id` — trades a dangling reference for an ignored prop.

`useFormField()` returns `null` outside a field, so a control used bare needs no field and no conditional.

## Where the message renders

All three controls render their message **outside** their own chrome: `data-slot="input-field"`, `"textarea-field"`, or `"select-field"` wraps the control and the message in a `flex-col gap-1` column, and only when a message exists — a control without one keeps its exact previous DOM, so no consumer's layout changes.

The textarea is the case that forces this. Its compound mode is a raised box with a scroll region and a resize footer, and `ScrollableOverlay` makes it a scroll container; a message inside would scroll with the text and sit inside the raised edge. The select is the same story one level down: `SelectTrigger` is the styled, `aria-invalid`-recoloured element, so a message inside it would inherit button styling, and a wrapper `div` inside `BaseSelect.Trigger` would change the trigger's own layout. Message outside, in all three.

The cost is that `Input`'s root element is a `div` when a message is present and the `input` when it is not. That is deliberate — a always-present wrapper would break the many consumers that place `<Input>` as a direct flex child — and it is why the wrapper carries `data-slot`.

## Announcement

`FormMessage` renders `role="alert"`. A field error that appears after a submit attempt is the one live-region case the kit cannot leave to the consumer: the control is still focused, so nothing would be read otherwise. `role="alert"` on a `<p>` that only exists while the message is non-empty means the message is announced when it appears, and there is no empty alert region at rest.

`FormMessage` renders `null` for `null`, `undefined`, `false`, and `""` — checked by the internal `hasContent` helper that all three controls share, so "no message" has exactly one definition.

## Colour

The message and the required marker use `--error-text`, the theme's error-on-surface token, matching `Button`'s `destructive` text. The raised edge does not get a class here: `aria-invalid` on the control already recolours it through the `oc-field` rule in `tokens.css`, which also means a consumer's own invalid styling keeps working.
