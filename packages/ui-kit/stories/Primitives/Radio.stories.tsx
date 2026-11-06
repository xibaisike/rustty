import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";

import { Radio } from "../../src/components/radio";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Radio",
  component: Radio,
  tags: ["autodocs"],
  parameters: docs(
    "A single radio in a group. The group owns the value, so each `Radio` receives `checked` plus an `onChange` that selects it. A checked radio ignores further presses, and the neutral mark matches the checkbox rather than spending the primary colour.",
    `import { Radio } from "@ttyx/ui-kit";

<div role="radiogroup" aria-label="Transport">
  <Radio checked={transport === "fast"} onChange={() => setTransport("fast")} ariaLabel="Fast" />
  <Radio checked={transport === "careful"} onChange={() => setTransport("careful")} ariaLabel="Careful" />
</div>;`,
  ),
  argTypes: {
    checked: {
      control: "boolean",
      description: "Whether this option is the group's value.",
    },
    onChange: {
      action: "selected",
      description:
        "Selects this option; called only when it is not already checked.",
    },
    disabled: {
      control: "boolean",
      description: "Dims it and removes it from the keyboard ring.",
      table: { defaultValue: { summary: "false" } },
    },
    ariaLabel: {
      control: "text",
      description:
        "Accessible name when the radio has no visible label element.",
    },
    className: {
      control: false,
      description: "Merged onto the circle; `iconClassName` styles the dot.",
    },
  },
  args: {
    checked: false,
    disabled: false,
    ariaLabel: "Fast",
    onChange: () => undefined,
  },
} satisfies Meta<typeof Radio>;

export default meta;
type Story = StoryObj<typeof meta>;

function PlaygroundDemo(args: React.ComponentProps<typeof Radio>) {
  const [checked, setChecked] = useState(args.checked);
  useEffect(() => setChecked(args.checked), [args.checked]);
  return (
    <label className="flex items-center gap-2 typography-ui-label">
      <Radio
        {...args}
        checked={checked}
        onChange={() => {
          setChecked(true);
          args.onChange();
        }}
      />
      Fast
    </label>
  );
}

export const Playground: Story = {
  render: (args) => <PlaygroundDemo {...args} />,
  ...source(
    `<Radio checked={checked} onChange={() => setChecked(true)} ariaLabel="Fast" />`,
  ),
};

/** Enter or Space selects; a checked radio ignores further presses. */
function Group() {
  const [value, setValue] = useState("fast");
  return (
    <div
      role="radiogroup"
      aria-label="Transport"
      className="flex flex-col gap-2"
    >
      {[
        ["fast", "Fast"],
        ["careful", "Careful"],
        ["off", "Off (disabled)"],
      ].map(([key, label], index) => (
        <label
          key={key}
          className="flex items-center gap-2 typography-ui-label"
        >
          <Radio
            checked={value === key}
            onChange={() => setValue(key)}
            disabled={index === 2}
            ariaLabel={label}
          />
          {label}
        </label>
      ))}
    </div>
  );
}

export const Default: Story = {
  render: () => <Group />,
  ...source(`<div role="radiogroup" aria-label="Transport">
  {options.map((option) => (
    <label key={option.value} className="flex items-center gap-2">
      <Radio
        checked={value === option.value}
        onChange={() => setValue(option.value)}
        ariaLabel={option.label}
      />
      {option.label}
    </label>
  ))}
</div>`),
};

export const States: Story = {
  render: () => (
    <div className="flex items-center gap-4">
      <Radio checked onChange={() => undefined} ariaLabel="Selected" />
      <Radio
        checked={false}
        onChange={() => undefined}
        ariaLabel="Unselected"
      />
      <Radio
        checked={false}
        onChange={() => undefined}
        disabled
        ariaLabel="Disabled"
      />
    </div>
  ),
  ...source(`<Radio checked onChange={noop} ariaLabel="Selected" />
<Radio checked={false} onChange={noop} ariaLabel="Unselected" />
<Radio checked={false} disabled onChange={noop} ariaLabel="Disabled" />`),
};
