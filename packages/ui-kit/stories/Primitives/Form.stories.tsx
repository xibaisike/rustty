import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import {
  Form,
  FormActions,
  FormField,
  FormMessage,
} from "../../src/components/form";
import { Input } from "../../src/components/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../src/components/select";
import { Textarea } from "../../src/components/textarea";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Form",
  component: Form,
  tags: ["autodocs"],
  parameters: docs(
    "A form of labelled fields. `FormField` stacks the label, the control, the hint and the validation message, and wires them together: the label names the control, the hint and message are its `aria-describedby`, and an error marks it invalid. The control inside inherits all of it, so a field is markup, not plumbing.",
    `import { Button, Form, FormActions, FormField, Input } from "@ttyx/ui-kit";

<Form onSubmit={(event) => event.preventDefault()}>
  <FormField
    label="Session name"
    description="Shown in the sidebar and the tab."
    error={nameError}
    required
  >
    <Input value={name} onChange={(event) => setName(event.target.value)} />
  </FormField>
  <FormActions>
    <Button type="submit">Save</Button>
  </FormActions>
</Form>;`,
    { subcomponents: { FormField, FormActions, FormMessage } },
  ),
  argTypes: {
    noValidate: {
      control: "boolean",
      description:
        "Turns native validation bubbles off so the field's own message is the one the user sees.",
      table: { defaultValue: { summary: "true" } },
    },
    onSubmit: {
      action: "submitted",
      description: "Native submit handler; call `preventDefault()` to own it.",
    },
    className: {
      control: false,
      description: "Merged last with `cn()`; a consumer class wins conflicts.",
    },
  },
  args: { noValidate: true },
} satisfies Meta<typeof Form>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The reference field stack: label, control, hint, message. */
export const Default: Story = {
  render: (args) => (
    <Form
      {...args}
      className="w-80"
      onSubmit={(event) => event.preventDefault()}
    >
      <FormField
        label="Session name"
        description="Shown in the sidebar and the tab."
      >
        <Input defaultValue="ttyx-1" />
      </FormField>
      <FormActions>
        <Button type="submit">Save</Button>
      </FormActions>
    </Form>
  ),
  ...source(`<Form onSubmit={(event) => event.preventDefault()}>
  <FormField label="Session name" description="Shown in the sidebar and the tab.">
    <Input defaultValue="ttyx-1" />
  </FormField>
  <FormActions>
    <Button type="submit">Save</Button>
  </FormActions>
</Form>`),
};

/** Every shape of field the kit has: text, multiline, and a select. */
export const FieldShapes: Story = {
  render: () => {
    const [model, setModel] = useState("fast");
    return (
      <Form className="w-80" onSubmit={(event) => event.preventDefault()}>
        <FormField
          label="Session name"
          description="Lowercase, no spaces."
          required
        >
          <Input placeholder="ttyx-1" />
        </FormField>
        <FormField label="Model">
          <Select value={model} onValueChange={setModel}>
            <SelectTrigger className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="fast">Fast</SelectItem>
              <SelectItem value="balanced">Balanced</SelectItem>
              <SelectItem value="deep">Deep</SelectItem>
            </SelectContent>
          </Select>
        </FormField>
        <FormField
          label="System prompt"
          description="Applies to every turn in this session."
        >
          <Textarea rows={3} placeholder="You are a concise assistant." />
        </FormField>
      </Form>
    );
  },
  ...source(`<Form onSubmit={(event) => event.preventDefault()}>
  <FormField label="Session name" description="Lowercase, no spaces." required>
    <Input placeholder="ttyx-1" />
  </FormField>
  <FormField label="Model">
    <Select value={model} onValueChange={setModel}>
      <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectItem value="fast">Fast</SelectItem>
        <SelectItem value="deep">Deep</SelectItem>
      </SelectContent>
    </Select>
  </FormField>
  <FormField label="System prompt" description="Applies to every turn in this session.">
    <Textarea rows={3} placeholder="You are a concise assistant." />
  </FormField>
</Form>`),
};

/** An error marks the control invalid, replaces nothing, and is announced. */
export const WithValidation: Story = {
  render: () => {
    const [name, setName] = useState("ttyx 1");
    const [prompt, setPrompt] = useState("");
    const error = name.includes(" ")
      ? "Use lowercase letters and dashes."
      : undefined;
    return (
      <Form className="w-80" onSubmit={(event) => event.preventDefault()}>
        <FormField
          label="Session name"
          description="Lowercase letters and dashes."
          error={error}
          required
        >
          <Input
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
        <FormField
          label="System prompt"
          error={
            prompt.length > 0 && prompt.length < 12
              ? "Write at least 12 characters."
              : undefined
          }
        >
          <Textarea
            rows={2}
            value={prompt}
            placeholder="Be concise."
            onChange={(event) => setPrompt(event.target.value)}
          />
        </FormField>
        <FormActions>
          <Button type="submit" disabled={Boolean(error)}>
            Save
          </Button>
        </FormActions>
      </Form>
    );
  },
  ...source(`<FormField label="Session name" error={nameError} required>
  <Input value={name} onChange={(event) => setName(event.target.value)} />
</FormField>`),
};

/** Disabled and invalid through the field: the control needs no props. */
export const FieldStates: Story = {
  render: () => (
    <Form className="w-80" onSubmit={(event) => event.preventDefault()}>
      <FormField
        label="Invalid, message shown"
        error="A session with that name exists."
      >
        <Input defaultValue="ttyx-1" />
      </FormField>
      <FormField label="Invalid, message elsewhere" invalid>
        <Input defaultValue="ttyx-1" />
      </FormField>
      <FormField label="Disabled" disabled>
        <Input defaultValue="locked" />
      </FormField>
      <FormField
        label="Required, empty"
        required
        description="The label carries the marker."
      >
        <Input />
      </FormField>
    </Form>
  ),
  ...source(`<FormField label="Invalid, message shown" error="A session with that name exists.">
  <Input defaultValue="ttyx-1" />
</FormField>
<FormField label="Disabled" disabled>
  <Input defaultValue="locked" />
</FormField>`),
};

/**
 * The controls also carry their own message, for a field that is not wrapped in
 * a `FormField` — a toolbar row, a search box, a rename row.
 */
export const StandaloneMessages: Story = {
  render: () => (
    <div className="flex w-80 flex-col gap-3">
      <Input
        aria-label="Filter"
        defaultValue="["
        validationMessage="Not a valid pattern."
      />
      <Textarea
        aria-label="Note"
        defaultValue="note"
        validationMessage="Too long."
      />
      <Select defaultValue="fast">
        <SelectTrigger
          aria-label="Model"
          validationMessage="That model is retired."
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="fast">Fast</SelectItem>
        </SelectContent>
      </Select>
      <FormMessage>
        A message on its own renders the same type and colour.
      </FormMessage>
    </div>
  ),
  ...source(`<Input aria-label="Filter" defaultValue="[" validationMessage="Not a valid pattern." />
<Textarea aria-label="Note" validationMessage="Too long." />
<Select defaultValue="fast">
  <SelectTrigger aria-label="Model" validationMessage="That model is retired.">
    <SelectValue />
  </SelectTrigger>
  <SelectContent>…</SelectContent>
</Select>`),
};
