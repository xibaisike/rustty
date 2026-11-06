import type { Meta, StoryObj } from "@storybook/react";
import { useEffect, useState } from "react";

import { Switch } from "../../src/components/switch";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Switch",
  component: Switch,
  tags: ["autodocs"],
  parameters: docs(
    'A binary setting that applies immediately. Base UI owns the semantics (`role="switch"`, Space toggles, `aria-checked`), and the thumb mirrors under RTL. Use a checkbox when the choice is submitted with a form; use a switch when it takes effect now.',
    `import { Switch } from "@ttyx/ui-kit";

<Switch checked={on} onCheckedChange={setOn} aria-label="Mouse tracking" />;`,
  ),
  argTypes: {
    checked: { control: "boolean", description: "Controlled on/off state." },
    defaultChecked: {
      control: "boolean",
      description: "Initial state when uncontrolled.",
    },
    onCheckedChange: {
      action: "changed",
      description: "Called with the next on/off state.",
    },
    disabled: {
      control: "boolean",
      description: "Dims it and removes it from interaction.",
    },
    loading: {
      control: "boolean",
      description:
        "Keeps the current state, spins the thumb, and reports `aria-busy`.",
      table: { defaultValue: { summary: "false" } },
    },
    required: {
      control: "boolean",
      description: "Marks the field required in a form.",
    },
    name: { control: "text", description: "Form field name." },
    "aria-label": {
      control: "text",
      description: "Accessible name for a standalone switch.",
    },
  },
  args: {
    checked: true,
    loading: false,
    disabled: false,
    "aria-label": "Mouse tracking",
  },
} satisfies Meta<typeof Switch>;

export default meta;
type Story = StoryObj<typeof meta>;

function PlaygroundDemo(args: React.ComponentProps<typeof Switch>) {
  const [on, setOn] = useState(args.checked);
  useEffect(() => setOn(args.checked), [args.checked]);
  return (
    <Switch
      {...args}
      checked={on}
      onCheckedChange={(next) => {
        setOn(next);
        args.onCheckedChange?.(next, {} as never);
      }}
    />
  );
}

export const Playground: Story = {
  render: (args) => <PlaygroundDemo {...args} />,
  ...source(
    `<Switch checked={on} onCheckedChange={setOn} aria-label="Mouse tracking" />`,
  ),
};

/** Base UI owns the keyboard: Space toggles, and `role="switch"` is its own. */
function Controlled() {
  const [on, setOn] = useState(true);
  return (
    <Switch checked={on} onCheckedChange={setOn} aria-label="Mouse tracking" />
  );
}

export const Default: Story = {
  render: () => <Controlled />,
  ...source(
    `<Switch checked={on} onCheckedChange={setOn} aria-label="Mouse tracking" />`,
  ),
};

/** A loading switch keeps its state, spins its thumb and reports aria-busy. */
export const Loading: Story = {
  args: { loading: true, checked: true, "aria-label": "Reconnecting" },
  ...source(`<Switch loading checked aria-label="Reconnecting" />`),
};

export const Off: Story = {
  args: { checked: false, "aria-label": "Verbose" },
  ...source(`<Switch checked={false} aria-label="Verbose" />`),
};

export const Rtl: Story = {
  ...source(`<div dir="rtl">
  <Switch defaultChecked aria-label="التتبع" />
</div>`),
  parameters: {
    docs: {
      description: {
        story: 'The thumb travels the other way under `dir="rtl"`.',
      },
      source: {
        code: `<div dir="rtl">\n  <Switch defaultChecked aria-label="التتبع" />\n</div>`,
        language: "tsx",
      },
    },
  },
  render: () => (
    <div dir="rtl" className="flex items-center gap-2 typography-ui-label">
      <Switch defaultChecked aria-label="التتبع" />
      <span>thumb mirrors</span>
    </div>
  ),
};
