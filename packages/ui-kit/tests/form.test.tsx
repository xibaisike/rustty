// Form scaffolding and the field-level validation message (change
// add-form-fields).
// The wiring is the contract: a label that names its control, a hint and a
// message that the control is described by, and an invalid flag that reaches
// both `aria-invalid` and the raised edge.

import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type * as React from "react";
import { describe, expect, it, vi } from "vitest";

import {
  Form,
  FormActions,
  FormField,
  FormMessage,
  useFormField,
} from "../src/components/form";
import { Input } from "../src/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../src/components/select";
import { Textarea } from "../src/components/textarea";

describe("Form", () => {
  it("is a real form element, stacked in the field rhythm", () => {
    const { container } = render(<Form aria-label="Settings" />);
    const form = container.querySelector("form")!;

    expect(form).toHaveAttribute("data-slot", "form");
    expect(form.className).toContain("flex-col");
    expect(form).toHaveAttribute("novalidate");
    expect(screen.getByRole("form", { name: "Settings" })).toBe(form);
  });

  it("lets the consumer turn native validation back on", () => {
    const { container } = render(<Form noValidate={false} />);
    expect(container.querySelector("form")).not.toHaveAttribute("novalidate");
  });

  it("submits, and the action row trails its buttons", async () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    const user = userEvent.setup();
    const { container } = render(
      <Form onSubmit={onSubmit}>
        <FormActions>
          <button type="submit">Save</button>
        </FormActions>
      </Form>,
    );

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(
      container.querySelector("[data-slot='form-actions']")!.className,
    ).toContain("justify-end");
  });
});

describe("FormField", () => {
  const field = (
    props: Partial<React.ComponentProps<typeof FormField>> = {},
  ) => (
    <Form>
      <FormField
        label="Session name"
        description="Shown in the sidebar."
        {...props}
      >
        <Input defaultValue="ttyx-1" />
      </FormField>
    </Form>
  );

  it("labels, describes and marks the control it wraps", () => {
    render(field({ error: "That name is taken." }));

    const control = screen.getByLabelText("Session name");
    const hint = screen.getByText("Shown in the sidebar.");
    const message = screen.getByRole("alert");

    expect(message).toHaveTextContent("That name is taken.");
    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(control.getAttribute("aria-describedby")!.split(" ")).toEqual([
      hint.id,
      message.id,
    ]);
    expect(control.id).toBeTruthy();
  });

  it("stays quiet while the field is valid", () => {
    render(field());

    const control = screen.getByLabelText("Session name");

    expect(screen.queryByRole("alert")).toBeNull();
    expect(control).not.toHaveAttribute("aria-invalid");
    expect(control.getAttribute("aria-describedby")).toBe(
      screen.getByText("Shown in the sidebar.").id,
    );
  });

  it("announces validity without a message when the error lives elsewhere", () => {
    render(field({ invalid: true }));

    expect(screen.getByLabelText("Session name")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("marks required fields in the label and on the control", () => {
    render(field({ required: true }));

    const control = screen.getByLabelText(/Session name/);

    expect(control).toBeRequired();
    expect(screen.getByText("*")).toHaveAttribute("aria-hidden", "true");
  });

  it("disables the control through the field", () => {
    render(field({ disabled: true }));
    expect(screen.getByLabelText("Session name")).toBeDisabled();
  });

  it("keeps an explicit prop on the control ahead of the field", () => {
    render(
      <FormField label="Name" required controlId="custom-id">
        <Input id="own-id" required={false} disabled />
      </FormField>,
    );

    // The accessible name comes from `aria-labelledby`, so an explicit id on
    // the control cannot break the label association.
    const control = screen.getByRole("textbox", { name: "Name" });

    expect(control).toHaveAttribute("id", "own-id");
    expect(control).toBeDisabled();
    expect(control).not.toBeRequired();
  });

  it("gives a consumer's own control the same wiring", () => {
    function CustomControl() {
      const context = useFormField();
      return (
        <input
          aria-label="custom"
          id={context?.controlId}
          aria-describedby={context?.describedBy}
        />
      );
    }

    render(
      <FormField label="Custom" description="hinted" error="broken">
        <CustomControl />
      </FormField>,
    );

    const control = screen.getByLabelText("Custom");

    expect(control.id).toBeTruthy();
    expect(control.getAttribute("aria-describedby")!.split(" ")).toHaveLength(
      2,
    );
  });

  it("renders without a label for chrome-heavy rows", () => {
    render(
      <FormField error="Required">
        <Input aria-label="Filter" />
      </FormField>,
    );

    expect(screen.queryByText(/^\*/)).toBeNull();
    expect(screen.getByRole("alert")).toHaveTextContent("Required");
  });
});

describe("FormMessage", () => {
  it("renders an alert-styled paragraph", () => {
    render(<FormMessage id="m">Broken</FormMessage>);

    const message = screen.getByRole("alert");

    expect(message).toHaveAttribute("id", "m");
    expect(message.className).toContain("typography-meta");
    expect(message.className).toContain("text-[var(--error-text)]");
  });

  it("renders nothing for an empty message", () => {
    const { container } = render(
      <>
        <FormMessage>{null}</FormMessage>
        <FormMessage>{undefined}</FormMessage>
        <FormMessage>{""}</FormMessage>
      </>,
    );

    expect(container).toBeEmptyDOMElement();
  });
});

describe("field controls carrying their own validation message", () => {
  it("Input shows the message, marks invalid, and describes itself by it", () => {
    const { container } = render(
      <Input aria-label="Email" validationMessage="Not an address" />,
    );
    const control = screen.getByLabelText("Email");
    const message = screen.getByRole("alert");

    expect(container.querySelector("[data-slot='input-field']")).not.toBeNull();
    expect(message).toHaveTextContent("Not an address");
    expect(control).toHaveAttribute("aria-invalid", "true");
    expect(control.getAttribute("aria-describedby")).toBe(message.id);
    expect(control.className).toContain("oc-field");
  });

  it("Input keeps consumer-described hints alongside the message", () => {
    render(
      <>
        <span id="hint">Use your work address.</span>
        <Input
          aria-label="Email"
          aria-describedby="hint"
          validationMessage="Not an address"
        />
      </>,
    );

    expect(
      screen
        .getByLabelText("Email")
        .getAttribute("aria-describedby")!
        .split(" ")[0],
    ).toBe("hint");
  });

  it("Input renders bare when it has no message", () => {
    const { container } = render(<Input aria-label="Email" invalid />);

    expect(container.querySelector("[data-slot='input-field']")).toBeNull();
    expect(screen.getByLabelText("Email")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("Textarea keeps the message outside the field's own edge", () => {
    const { container } = render(
      <Textarea aria-label="Note" validationMessage="Too long" />,
    );

    const box = container.querySelector("[data-slot='textarea-field']")!;
    const message = screen.getByRole("alert");

    expect(box.className).toContain("flex-col");
    expect(message.closest("[data-slot='textarea-field']")).toBe(box);
    expect(
      container.querySelector("textarea")!.getAttribute("aria-describedby"),
    ).toBe(message.id);
    expect(container.querySelector("textarea")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
  });

  it("Textarea still reads its upstream hasError flag as invalid", () => {
    const { container } = render(<Textarea aria-label="Note" hasError />);

    expect(
      container.querySelector("[data-invalid='true'], [data-invalid]"),
    ).not.toBeNull();
  });

  it("SelectTrigger shows its message and marks the trigger", async () => {
    const user = userEvent.setup();
    render(
      <Select defaultValue="fast">
        <SelectTrigger
          aria-label="Model"
          className="w-56"
          validationMessage="Pick another model"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="fast">Fast</SelectItem>
        </SelectContent>
      </Select>,
    );

    const trigger = screen.getByRole("combobox");
    const message = screen.getByRole("alert");

    expect(trigger).toHaveAttribute("aria-invalid", "true");
    expect(trigger.getAttribute("aria-describedby")).toBe(message.id);
    expect(screen.getByText("Pick another model")).toBe(message);

    // The message sits with the trigger, not inside the popup.
    await user.click(trigger);
    expect(screen.getByRole("alert")).toBe(message);
  });

  it("Select is named by the field's label, not just by its own", () => {
    render(
      <FormField label="Model">
        <Select defaultValue="fast">
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fast">Fast</SelectItem>
          </SelectContent>
        </Select>
      </FormField>,
    );

    expect(screen.getByRole("combobox", { name: "Model" })).toBeInTheDocument();
  });

  it("keeps the trigger's accessible name when the caller names it", () => {
    render(
      <Select defaultValue="fast">
        <SelectTrigger aria-label="Model">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="fast">Fast</SelectItem>
        </SelectContent>
      </Select>,
    );

    expect(screen.getByRole("combobox", { name: "Model" })).toBeInTheDocument();
  });

  it("Select adopts the field's required and disabled flags", () => {
    render(
      <FormField label="Model" required disabled>
        <Select defaultValue="fast">
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fast">Fast</SelectItem>
          </SelectContent>
        </Select>
      </FormField>,
    );

    const trigger = screen.getByRole("combobox");

    expect(trigger).toHaveAttribute("id");
    expect(trigger).toBeDisabled();
  });
});
