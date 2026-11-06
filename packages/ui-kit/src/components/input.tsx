// derived from: openchamber/packages/ui/src/components/ui/input.tsx @ 2b94db847
import * as React from "react";

import { cn } from "../lib/utils";
import { FormMessage, hasContent, joinAriaIds, useFormField } from "./form";

type InputProps = React.ComponentProps<"input"> & {
  /**
   * `compact` (h-7) for toolbars and filter rows, where it sits beside
   * `size="sm"` buttons and compact dropdown triggers; `default` (h-8) for
   * forms and dialogs. Named apart from the native numeric `size` attribute.
   */
  inputSize?: "default" | "compact";
  /** Boolean shorthand for `aria-invalid`; implied by `validationMessage`. */
  invalid?: boolean;
  /**
   * Validation message rendered under the field. The field is marked invalid
   * and described by the message, so the two can never drift apart. Inside a
   * `FormField`, let the field's `error` carry it instead.
   */
  validationMessage?: React.ReactNode;
  /**
   * Controls rendered inside the field at its trailing end — inline toggles
   * such as a query's match-case / whole-word / regex flags, or a clear
   * button. With actions, the field chrome (raised edge, focus and invalid
   * recolour, hover tint) moves from the `<input>` onto a wrapping control
   * box, and `className` moves with it, so a width class sizes the input and
   * its actions as one unit. `ref`, `id`, the `aria-*` wiring and every
   * other prop stay on the `<input>` itself, and clicking the box's chrome
   * focuses it. Dimming and inertness follow the input alone: an action
   * that disables itself never greys the field.
   */
  actions?: React.ReactNode;
  /**
   * Focus border tint, applied only while the field has focus: `info`,
   * `error` and `warn` recolour the raised edge with the shared status
   * token, `rainbow` paints it as a hue cycle. Unset keeps the default
   * focus brightening. Decoration, never feedback — an invalid field still
   * shows its error edge.
   */
  variant?: "info" | "error" | "warn" | "rainbow";
};

function Input({
  className,
  type,
  inputSize = "default",
  invalid,
  validationMessage,
  actions,
  variant,
  id: idProp,
  required: requiredProp,
  disabled: disabledProp,
  "aria-describedby": describedByProp,
  "aria-labelledby": labelledByProp,
  "aria-invalid": ariaInvalidProp,
  ...props
}: InputProps) {
  const field = useFormField();
  // The field owns the ids when it is present; an explicit prop still wins.
  const generatedId = React.useId();
  const messageId = `${generatedId}-message`;
  const showsMessage = hasContent(validationMessage);
  const showsActions = hasContent(actions);
  const describedBy = joinAriaIds(
    field?.describedBy,
    describedByProp,
    showsMessage ? messageId : undefined,
  );
  const markedInvalid = Boolean(
    invalid ||
      field?.invalid ||
      showsMessage ||
      ariaInvalidProp === true ||
      ariaInvalidProp === "true",
  );
  const isInvalid = ariaInvalidProp ?? (markedInvalid || undefined);

  const controlProps = {
    id: idProp ?? field?.controlId,
    disabled: disabledProp ?? field?.disabled,
    required: requiredProp ?? field?.required,
    "aria-invalid": isInvalid,
    "aria-describedby": describedBy,
    "aria-labelledby": labelledByProp ?? field?.labelledBy,
  };

  const input = (
    <input
      type={type}
      data-slot="input"
      data-variant={variant}
      className={
        showsActions
          ? cn(
              // Chromeless inside the control box: the box carries the edge.
              "text-foreground placeholder:text-muted-foreground selection:bg-interactive-selection selection:text-interactive-selection-foreground h-full min-w-0 flex-1 appearance-none bg-transparent ps-2.5 pe-2 py-1 typography-markdown outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:typography-ui-label file:font-medium disabled:cursor-not-allowed md:typography-ui-label",
            )
          : cn(
              "oc-surface-elevated",
              "text-foreground file:text-foreground placeholder:text-muted-foreground selection:bg-interactive-selection selection:text-interactive-selection-foreground bg-[var(--surface-elevated)] appearance-none flex w-full min-w-0 rounded-md px-2.5 py-1 typography-markdown outline-none file:inline-flex file:h-7 file:border-0 file:bg-transparent file:typography-ui-label file:font-medium disabled:pointer-events-none disabled:cursor-not-allowed disabled:opacity-50 md:typography-ui-label",
              inputSize === "compact" ? "h-7" : "h-8",
              // Raised edge; focus and aria-invalid recolour it (tokens.css)
              "oc-raised oc-field focus-visible:outline-none",
              "hover:[&:not(:focus)]:[background-image:linear-gradient(var(--interactive-hover),var(--interactive-hover))]",
              className,
            )
      }
      spellCheck={false}
      autoComplete="off"
      autoCorrect="off"
      autoCapitalize="off"
      {...controlProps}
      {...props}
    />
  );

  const controlRef = React.useRef<HTMLDivElement>(null);
  // Clicking the box chrome — the padding around the field and the actions —
  // focuses the field, while an action keeps its own click.
  const focusInnerInput = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      const target = event.target as HTMLElement;
      if (target.closest('input, button, a, select, [role="button"]')) return;
      const inner = controlRef.current?.querySelector("input");
      if (inner && document.activeElement !== inner) {
        event.preventDefault();
        inner.focus();
      }
    },
    [],
  );

  const unit = showsActions ? (
    <div
      ref={controlRef}
      data-slot="input-control"
      data-invalid={markedInvalid || undefined}
      data-variant={variant}
      onPointerDown={focusInnerInput}
      className={cn(
        "oc-surface-elevated",
        "text-foreground bg-[var(--surface-elevated)] flex w-full min-w-0 items-center rounded-md pe-1",
        inputSize === "compact" ? "h-7" : "h-8",
        // Raised edge; focus-within and data-invalid recolour it (tokens.css)
        "oc-raised oc-field",
        "hover:[&:not(:focus-within)]:[background-image:linear-gradient(var(--interactive-hover),var(--interactive-hover))]",
        // Scoped to the input itself: an action that disables itself (a clear
        // button on an empty field) must not deaden the whole control.
        "has-[input:disabled]:pointer-events-none has-[input:disabled]:opacity-50",
        className,
      )}
    >
      {input}
      <div
        data-slot="input-actions"
        className="flex shrink-0 items-center gap-0.5"
      >
        {actions}
      </div>
    </div>
  ) : (
    input
  );

  if (!showsMessage) return unit;

  return (
    <div
      data-slot="input-field"
      data-invalid={markedInvalid || undefined}
      className="flex min-w-0 flex-col gap-1"
    >
      {unit}
      <FormMessage id={messageId}>{validationMessage}</FormMessage>
    </div>
  );
}

export { Input };
