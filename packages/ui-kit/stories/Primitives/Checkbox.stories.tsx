import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";

import { Checkbox } from "../../src/components/checkbox";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Checkbox",
  component: Checkbox,
  tags: ["autodocs"],
  parameters: docs(
    "A controlled checkbox. The mark carries the checked state (the primary colour stays reserved for primary actions), and the component stops its own click from toggling a clickable parent row twice. Use `indeterminate` for a parent whose children are partly selected.",
    `import { Checkbox } from "@ttyx/ui-kit";
import { useState } from "react";

const [checked, setChecked] = useState(false);

<label className="flex items-center gap-2">
  <Checkbox checked={checked} onChange={setChecked} ariaLabel="Draft changes" />
  Draft changes
</label>;`,
  ),
  argTypes: {
    checked: {
      control: "boolean",
      description: "Controlled checked state.",
      table: { type: { summary: "boolean" } },
    },
    indeterminate: {
      control: "boolean",
      description:
        "Partial selection. Keeps the box marked and renders a dash instead of a check.",
      table: { defaultValue: { summary: "false" } },
    },
    disabled: {
      control: "boolean",
      description: "Dims the box and removes it from interaction.",
      table: { defaultValue: { summary: "false" } },
    },
    onChange: {
      action: "changed",
      description:
        "Called with the next boolean; the kit never keeps the state.",
    },
    ariaLabel: {
      control: "text",
      description:
        "Accessible name when the checkbox has no visible label element.",
    },
    className: {
      control: false,
      description: "Merged onto the box; `iconClassName` styles the mark.",
    },
    size: {
      control: false,
      description:
        "Deprecated: the size is fixed. Kept for backwards compatibility.",
      table: { type: { summary: '"sm" | "default" | undefined' } },
    },
  },
  args: {
    checked: false,
    indeterminate: false,
    disabled: false,
    ariaLabel: "Draft changes",
    onChange: () => undefined,
  },
} satisfies Meta<typeof Checkbox>;

export default meta;
type Story = StoryObj<typeof meta>;

function PlaygroundDemo(args: React.ComponentProps<typeof Checkbox>) {
  const [checked, setChecked] = useState(args.checked);
  useEffect(() => setChecked(args.checked), [args.checked]);
  return (
    <label className="flex items-center gap-2 typography-ui-label">
      <Checkbox
        {...args}
        checked={checked}
        onChange={(next) => {
          setChecked(next);
          args.onChange(next);
        }}
      />
      Draft changes
    </label>
  );
}

/** Interactive: toggle the box or change a control. */
export const Playground: Story = {
  render: (args) => <PlaygroundDemo {...args} />,
  ...source(
    `<Checkbox checked={checked} onChange={setChecked} ariaLabel="Draft changes" />`,
  ),
};

function Controlled({
  indeterminate = false,
  disabled = false,
}: {
  indeterminate?: boolean;
  disabled?: boolean;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <label className="flex items-center gap-2 typography-ui-label">
      <Checkbox
        checked={checked}
        indeterminate={indeterminate}
        disabled={disabled}
        onChange={setChecked}
        ariaLabel="Draft changes"
      />
      Draft changes
    </label>
  );
}

/** Space toggles it; a click on the row does not double-toggle. */
export const Default: Story = {
  render: () => <Controlled />,
  ...source(
    `<Checkbox checked={checked} onChange={setChecked} ariaLabel="Draft changes" />`,
  ),
};

export const Indeterminate: Story = {
  render: () => <Controlled indeterminate />,
  ...source(
    `<Checkbox checked={checked} indeterminate onChange={setChecked} ariaLabel="Some files selected" />`,
  ),
};

export const Disabled: Story = {
  render: () => <Controlled disabled />,
  ...source(
    `<Checkbox checked={checked} disabled onChange={setChecked} ariaLabel="Managed by policy" />`,
  ),
};

export const States: Story = {
  render: () => (
    <div className="flex flex-col gap-3">
      <Checkbox checked onChange={() => undefined} ariaLabel="Checked" />
      <Checkbox
        checked={false}
        onChange={() => undefined}
        ariaLabel="Unchecked"
      />
      <Checkbox
        checked
        indeterminate
        onChange={() => undefined}
        ariaLabel="Indeterminate"
      />
    </div>
  ),
  ...source(`<Checkbox checked onChange={noop} ariaLabel="Checked" />
<Checkbox checked={false} onChange={noop} ariaLabel="Unchecked" />
<Checkbox checked indeterminate onChange={noop} ariaLabel="Indeterminate" />`),
};

/** A parent row that selects a whole group. */
export const SelectAll: Story = {
  render: () => {
    const [all, setAll] = useState<boolean | "mixed">("mixed");
    return (
      <label className="flex items-center gap-2 typography-ui-label">
        <Checkbox
          checked={all === true}
          indeterminate={all === "mixed"}
          onChange={(next) => setAll(next)}
          ariaLabel="Select all files"
        />
        Select all files
      </label>
    );
  },
  ...source(`<Checkbox
  checked={all === true}
  indeterminate={all === "mixed"}
  onChange={setAll}
  ariaLabel="Select all files"
/>`),
};
