import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { NumberInput } from "../../src/components/number-input";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/NumberInput",
  component: NumberInput,
  tags: ["autodocs"],
  parameters: docs(
    "A controlled numeric field with steppers. Clicks settle on the latest value, `min`/`max` clamp input and typing, and `step` decides the decimal precision. Empty is a real state: with `onClear` the caller receives the clear instead of a coerced zero.",
    `import { NumberInput } from "@ttyx/ui-kit";
import { useState } from "react";

const [rows, setRows] = useState(4);

<NumberInput value={rows} onValueChange={setRows} min={1} max={8} aria-label="Rows" />;`,
  ),
  argTypes: {
    value: {
      control: "number",
      description: "Controlled value; `undefined` renders the empty state.",
    },
    onValueChange: {
      action: "changed",
      description: "Called with the next finite value.",
    },
    min: {
      control: "number",
      description: "Lower bound applied to typing and steppers.",
      table: { defaultValue: { summary: "-Infinity" } },
    },
    max: {
      control: "number",
      description: "Upper bound applied to typing and steppers.",
      table: { defaultValue: { summary: "Infinity" } },
    },
    step: {
      control: "number",
      description:
        "Stepper increment and the decimal precision values settle to.",
      table: { defaultValue: { summary: "1" } },
    },
    onClear: {
      action: "cleared",
      description:
        "Enables the clear action; called instead of `onValueChange` for empty.",
    },
    emptyLabel: {
      control: "text",
      description: "Text shown when the value is empty.",
      table: { defaultValue: { summary: "—" } },
    },
    fallbackValue: {
      control: "number",
      description: "Value used when an unparsable draft is committed.",
    },
    deferExternalValueWhileFocused: {
      control: "boolean",
      description:
        "Ignore external `value` changes while the field has focus (useful for live collaboration).",
      table: { defaultValue: { summary: "false" } },
    },
    disabled: {
      control: "boolean",
      description: "Dims the field and disables the steppers.",
    },
    containerClassName: {
      control: false,
      description: "Classes for the wrapper, not the input.",
    },
    "aria-label": {
      control: "text",
      description: "Accessible name for the field and its stepper buttons.",
    },
  },
  args: {
    value: 4,
    min: -Infinity,
    max: Infinity,
    step: 1,
    onValueChange: () => undefined,
    disabled: false,
  },
} satisfies Meta<typeof NumberInput>;

export default meta;
type Story = StoryObj<typeof meta>;

function PlaygroundDemo(args: React.ComponentProps<typeof NumberInput>) {
  const [current, setCurrent] = useState<number | undefined>(args.value);
  return (
    <NumberInput
      {...args}
      value={current}
      onValueChange={(next) => {
        setCurrent(next);
        args.onValueChange(next);
      }}
    />
  );
}

export const Playground: Story = {
  render: (args) => <PlaygroundDemo {...args} />,
  ...source(
    `<NumberInput value={rows} onValueChange={setRows} aria-label="Rows" />`,
  ),
};

function Controlled({
  min,
  max,
  step,
  value,
}: {
  min?: number;
  max?: number;
  step?: number;
  value: number;
}) {
  const [current, setCurrent] = useState(value);
  return (
    <NumberInput
      value={current}
      onValueChange={setCurrent}
      min={min}
      max={max}
      step={step}
      aria-label="Rows"
    />
  );
}

/** Back-to-back stepper clicks settle on the latest value, not a stale one. */
export const Default: Story = {
  render: () => <Controlled value={4} />,
  ...source(
    `<NumberInput value={rows} onValueChange={setRows} aria-label="Rows" />`,
  ),
};

export const Bounded: Story = {
  render: () => <Controlled value={1} min={1} max={8} />,
  ...source(
    `<NumberInput value={rows} onValueChange={setRows} min={1} max={8} aria-label="Rows" />`,
  ),
};

export const Fractional: Story = {
  render: () => <Controlled value={0.25} step={0.05} min={0} max={1} />,
  ...source(
    `<NumberInput value={ratio} onValueChange={setRatio} step={0.05} min={0} max={1} aria-label="Ratio" />`,
  ),
};

/** Empty is a real state: `onClear` gets it instead of a coerced zero. */
export const Clearable: Story = {
  render: () => {
    const [current, setCurrent] = useState<number | undefined>(undefined);
    return (
      <NumberInput
        value={current}
        onValueChange={(v) => setCurrent(v)}
        onClear={() => setCurrent(undefined)}
        emptyLabel="—"
        aria-label="Optional"
      />
    );
  },
  ...source(`const [current, setCurrent] = useState<number | undefined>(undefined);

<NumberInput
  value={current}
  onValueChange={setCurrent}
  onClear={() => setCurrent(undefined)}
  emptyLabel="—"
  aria-label="Optional"
/>`),
};

/** A labelled settings row: the field keeps its own width inside the row. */
export const InARow: Story = {
  render: () => {
    const [columns, setColumns] = useState(80);
    return (
      <div className="flex w-72 items-center justify-between gap-4 typography-ui-label">
        <span>Columns</span>
        <NumberInput
          value={columns}
          onValueChange={setColumns}
          min={20}
          max={240}
          aria-label="Columns"
        />
      </div>
    );
  },
  ...source(`<div className="flex items-center justify-between gap-4">
  <span>Columns</span>
  <NumberInput value={columns} onValueChange={setColumns} min={20} max={240} aria-label="Columns" />
</div>`),
};
