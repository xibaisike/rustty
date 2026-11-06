import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { FormField } from "../../src/components/form";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../../src/components/select";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Select",
  component: Select,
  tags: ["autodocs"],
  parameters: docs(
    "An anchored single-choice list built on Base UI. The trigger wears the same raised chrome as every dropdown trigger; the popup scrolls natively and flips, shifts and sizes against the safe-area-inset viewport. Use a radio group when every option should stay visible.",
    `import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@ttyx/ui-kit";

<Select value={theme} onValueChange={setTheme}>
  <SelectTrigger aria-label="Theme" className="w-56">
    <SelectValue placeholder="Choose a theme" />
  </SelectTrigger>
  <SelectContent>
    <SelectItem value="warm">Warm OKLCH</SelectItem>
    <SelectItem value="slate">Slate</SelectItem>
  </SelectContent>
</Select>;`,
    {
      subcomponents: {
        SelectTrigger,
        SelectValue,
        SelectContent,
        SelectItem,
        SelectGroup,
        SelectLabel,
      },
    },
  ),
  argTypes: {
    value: { control: "text", description: "Controlled selected value." },
    defaultValue: {
      control: "text",
      description: "Selected value when uncontrolled.",
    },
    onValueChange: {
      action: "changed",
      description: "Called with the next string value.",
    },
    open: { control: "boolean", description: "Controlled popup visibility." },
    defaultOpen: {
      control: "boolean",
      description: "Popup visibility when uncontrolled.",
    },
    onOpenChange: {
      action: "openChanged",
      description: "Called with the next open state.",
    },
    modal: {
      control: "boolean",
      description: "Whether the popup blocks outside interaction.",
      table: { defaultValue: { summary: "false" } },
    },
    disabled: {
      control: "boolean",
      description: "Disables the trigger and the popup.",
    },
    disableGlobalShortcuts: {
      control: "boolean",
      description:
        "Suspend consumer shortcuts while open (requires `suspendShortcuts`).",
      table: { defaultValue: { summary: "false" } },
    },
    suspendShortcuts: {
      control: false,
      description: "Consumer hook that hands global shortcuts back on close.",
    },
  },
  args: {
    value: "warm",
    onValueChange: () => undefined,
    modal: false,
    disableGlobalShortcuts: false,
  },
} satisfies Meta<typeof Select>;

export default meta;
type Story = StoryObj<typeof meta>;

function ThemeDemo() {
  const [value, setValue] = useState("warm");
  return (
    <Select value={value} onValueChange={setValue}>
      <SelectTrigger aria-label="Theme" className="w-56">
        <SelectValue placeholder="Choose a theme" />
      </SelectTrigger>
      <SelectContent>
        <SelectGroup>
          <SelectLabel>Warm</SelectLabel>
          <SelectItem value="warm">Warm OKLCH</SelectItem>
          <SelectItem value="sand">Sand</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectGroup>
          <SelectLabel>Cool</SelectLabel>
          <SelectItem value="slate">Slate</SelectItem>
          <SelectItem value="cold" disabled>
            Cold (unavailable)
          </SelectItem>
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** Same raised trigger chrome as every dropdown; the popup scrolls natively. */
export const Default: Story = {
  render: () => <ThemeDemo />,
  ...source(`<Select value={theme} onValueChange={setTheme}>
  <SelectTrigger aria-label="Theme" className="w-56">
    <SelectValue placeholder="Choose a theme" />
  </SelectTrigger>
  <SelectContent>
    <SelectGroup>
      <SelectLabel>Warm</SelectLabel>
      <SelectItem value="warm">Warm OKLCH</SelectItem>
      <SelectItem value="sand">Sand</SelectItem>
    </SelectGroup>
    <SelectSeparator />
    <SelectItem value="cold" disabled>Cold (unavailable)</SelectItem>
  </SelectContent>
</Select>`),
};

/** `item-aligned` pins the highlighted row over the trigger instead. */
export const ItemAligned: Story = {
  render: () => (
    <Select defaultValue="24" onValueChange={() => undefined}>
      <SelectTrigger aria-label="Font size" className="w-32">
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="item-aligned">
        {[12, 14, 16, 20, 24].map((n) => (
          <SelectItem key={n} value={String(n)}>
            {n}px
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ),
  ...source(`<Select defaultValue="24" onValueChange={setFontSize}>
  <SelectTrigger aria-label="Font size" className="w-32">
    <SelectValue />
  </SelectTrigger>
  <SelectContent position="item-aligned">
    <SelectItem value="12">12px</SelectItem>
    <SelectItem value="14">14px</SelectItem>
  </SelectContent>
</Select>`),
};

export const LongList: Story = {
  render: () => (
    <Select defaultValue="s30" onValueChange={() => undefined}>
      <SelectTrigger aria-label="Session" className="w-64">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Array.from({ length: 40 }, (_, i) => (
          <SelectItem key={i} value={`s${i}`}>
            session-{String(i + 1).padStart(2, "0")}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ),
  ...source(`<Select defaultValue="s30" onValueChange={setSession}>
  <SelectTrigger aria-label="Session" className="w-64">
    <SelectValue />
  </SelectTrigger>
  <SelectContent>
    {sessions.map((session) => (
      <SelectItem key={session.id} value={session.id}>{session.name}</SelectItem>
    ))}
  </SelectContent>
</Select>`),
};

/** The footer pattern: a field with a label, not a floating placeholder. */
export const InAForm: Story = {
  render: () => {
    const [value, setValue] = useState("utf-8");
    return (
      <label className="flex w-72 flex-col gap-1">
        <span className="typography-ui-label">Encoding</span>
        <Select value={value} onValueChange={setValue}>
          <SelectTrigger aria-label="Encoding">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="utf-8">UTF-8</SelectItem>
            <SelectItem value="utf-16">UTF-16</SelectItem>
            <SelectItem value="latin-1">Latin-1</SelectItem>
          </SelectContent>
        </Select>
      </label>
    );
  },
  ...source(`<label className="flex flex-col gap-1">
  <span className="typography-ui-label">Encoding</span>
  <Select value={encoding} onValueChange={setEncoding}>
    <SelectTrigger aria-label="Encoding"><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="utf-8">UTF-8</SelectItem>
      <SelectItem value="latin-1">Latin-1</SelectItem>
    </SelectContent>
  </Select>
</label>`),
};

/** Inside a `FormField`: the trigger inherits the id, `required` and the error. */
export const InFormField: Story = {
  render: () => {
    const [value, setValue] = useState("retired");
    return (
      <FormField
        label="Model"
        description="Applies to new turns only."
        error={value === "retired" ? "That model is retired." : undefined}
        className="w-64"
      >
        <Select value={value} onValueChange={setValue}>
          <SelectTrigger className="w-full">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="fast">Fast</SelectItem>
            <SelectItem value="retired">Retired</SelectItem>
          </SelectContent>
        </Select>
      </FormField>
    );
  },
  ...source(`<FormField label="Model" error={modelError} description="Applies to new turns only.">
  <Select value={model} onValueChange={setModel}>
    <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
    <SelectContent>
      <SelectItem value="fast">Fast</SelectItem>
    </SelectContent>
  </Select>
</FormField>`),
};

/** A trigger without a `FormField` carries its own message instead. */
export const WithValidationMessage: Story = {
  render: () => (
    <Select defaultValue="retired">
      <SelectTrigger
        aria-label="Model"
        className="w-56"
        validationMessage="That model is retired."
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="fast">Fast</SelectItem>
        <SelectItem value="retired">Retired</SelectItem>
      </SelectContent>
    </Select>
  ),
  ...source(`<Select defaultValue="retired">
  <SelectTrigger aria-label="Model" validationMessage="That model is retired.">
    <SelectValue />
  </SelectTrigger>
  <SelectContent>…</SelectContent>
</Select>`),
};
