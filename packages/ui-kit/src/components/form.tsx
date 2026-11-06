// Kit-authored form scaffolding: the label / hint / validation-message wiring
// upstream left to each app, extracted so a field reads the same everywhere.
// The controls themselves stay native (no headless layer to wrap), so what the
// kit owns here is the geometry, the ids, and the ARIA wiring — a control
// dropped inside a `FormField` adopts the field's id, description, invalid
// state, and required/disabled flags without further props.
import * as React from "react";

import { cn } from "../lib/utils";

type FormFieldContextValue = {
  /** id of the field's control; the label points at it. */
  controlId: string;
  /** id of the field's label, for `aria-labelledby`: names the control even
   * when the consumer gave the control an id of their own. */
  labelledBy: string | undefined;
  /** Space-joined ids of the hint and the message, for `aria-describedby`. */
  describedBy: string | undefined;
  invalid: boolean;
  required: boolean;
  disabled: boolean;
};

const FormFieldContext = React.createContext<FormFieldContextValue | null>(
  null,
);

/**
 * The enclosing field's wiring, or `null` outside a `FormField`. Kit controls
 * read it so they never repeat the ids; a consumer's own control can too.
 */
function useFormField(): FormFieldContextValue | null {
  return React.useContext(FormFieldContext);
}

/** Joins id lists the way `aria-describedby` wants them, dropping empties. */
function joinAriaIds(
  ...ids: Array<string | undefined | null | false>
): string | undefined {
  const joined = ids.filter(Boolean).join(" ");
  return joined === "" ? undefined : joined;
}

/** Whether a label/message value is something to render (not `null`, `false`, `""`). */
function hasContent(value: React.ReactNode): boolean {
  return (
    value !== null && value !== undefined && value !== false && value !== ""
  );
}

type FormProps = React.ComponentProps<"form">;

/**
 * A form element laid out as the kit's field stack. Native validation bubbles
 * are off by default so the field's own message is the one the user sees.
 */
function Form({ className, noValidate = true, ...props }: FormProps) {
  return (
    <form
      data-slot="form"
      noValidate={noValidate}
      className={cn("flex flex-col gap-4", className)}
      {...props}
    />
  );
}

type FormFieldProps = Omit<React.ComponentProps<"div">, "children"> & {
  /** Visible field name. The control is labelled by it. */
  label?: React.ReactNode;
  /** Hint under the control, announced with it. */
  description?: React.ReactNode;
  /** Validation message; a field with an error is also marked invalid. */
  error?: React.ReactNode;
  /** Shows the required marker and marks the control `required`. */
  required?: boolean;
  /** Disables the control through the field. */
  disabled?: boolean;
  /** Invalid without a message, when the message is shown elsewhere. */
  invalid?: boolean;
  /** The control's id; generated when omitted. Don't also set one on the control. */
  controlId?: string;
  /** Classes for the label row, e.g. to put an action at its end. */
  labelClassName?: string;
  children?: React.ReactNode;
};

/**
 * One field: label, control, hint, and validation message, stacked in the
 * kit's field rhythm. The control inside inherits the wiring.
 */
function FormField({
  label,
  description,
  error,
  required = false,
  disabled = false,
  invalid,
  controlId,
  className,
  labelClassName,
  children,
  ...props
}: FormFieldProps) {
  const generatedId = React.useId();
  const id = controlId ?? generatedId;
  const labelId = hasContent(label) ? `${id}-label` : undefined;
  const descriptionId = hasContent(description)
    ? `${id}-description`
    : undefined;
  const messageId = hasContent(error) ? `${id}-message` : undefined;
  const isInvalid = invalid ?? hasContent(error);

  const field = React.useMemo<FormFieldContextValue>(
    () => ({
      controlId: id,
      labelledBy: labelId,
      describedBy: joinAriaIds(descriptionId, messageId),
      invalid: isInvalid,
      required,
      disabled,
    }),
    [id, labelId, descriptionId, messageId, isInvalid, required, disabled],
  );

  return (
    <div
      data-slot="form-field"
      data-invalid={isInvalid || undefined}
      className={cn("flex min-w-0 flex-col gap-1.5", className)}
      {...props}
    >
      <FormFieldContext.Provider value={field}>
        {hasContent(label) ? (
          <label
            data-slot="form-label"
            id={labelId}
            htmlFor={id}
            className={cn(
              "typography-ui-label inline-flex items-center text-foreground select-none",
              labelClassName,
            )}
          >
            {label}
            {required ? (
              <span
                aria-hidden="true"
                className="ms-0.5 text-[var(--error-text)]"
              >
                *
              </span>
            ) : null}
          </label>
        ) : null}
        {children}
        {descriptionId ? (
          <p
            id={descriptionId}
            data-slot="form-description"
            className="typography-meta text-muted-foreground"
          >
            {description}
          </p>
        ) : null}
        {messageId ? <FormMessage id={messageId}>{error}</FormMessage> : null}
      </FormFieldContext.Provider>
    </div>
  );
}

type FormMessageProps = Omit<React.ComponentProps<"p">, "role">;

/**
 * A field's validation message. Announced when it appears, and addressed by
 * the control's `aria-describedby` — the kit's field controls render it
 * themselves from their `validationMessage` prop.
 */
function FormMessage({ className, children, ...props }: FormMessageProps) {
  if (!hasContent(children)) return null;
  return (
    <p
      role="alert"
      data-slot="form-message"
      className={cn("typography-meta text-[var(--error-text)]", className)}
      {...props}
    >
      {children}
    </p>
  );
}

type FormActionsProps = React.ComponentProps<"div">;

/** The form's action row: trailing buttons, in DOM order. */
function FormActions({ className, ...props }: FormActionsProps) {
  return (
    <div
      data-slot="form-actions"
      className={cn("flex items-center justify-end gap-2", className)}
      {...props}
    />
  );
}

export {
  Form,
  FormActions,
  FormField,
  type FormFieldProps,
  FormMessage,
  type FormMessageProps,
  type FormProps,
  hasContent,
  joinAriaIds,
  useFormField,
};
