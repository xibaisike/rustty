import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import { source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Button",
  component: Button,
  tags: ["autodocs"],
  parameters: {
    docs: {
      description: {
        component:
          "The one control every action goes through. `default` is the tinted primary action; every other variant is a quieter or more specific intent. Use `chip` for selection, `link` for navigation inside prose, and `destructive` only when the action discards something.",
      },
    },
  },
  argTypes: {
    variant: {
      control: "select",
      options: [
        "default",
        "neutral",
        "outline",
        "secondary",
        "ghost",
        "destructive",
        "info",
        "chip",
        "link",
      ],
      description:
        "The control's intent. `chip` is selection: pair it with `aria-pressed`. Every variant's hover/active look also holds under `aria-pressed`, so any toggle reads as latched. `ghost` is chromeless: muted text at rest, and its hover/active reply is a text-colour ramp up `--primary-base` (94% on hover, full while pressed, and held while `aria-pressed`), never a fill.",
      table: { defaultValue: { summary: "default" } },
    },
    size: {
      control: "select",
      options: ["xs", "sm", "default", "lg", "icon"],
      description:
        "Height from the control ladder. `icon` is a square for one glyph.",
      table: { defaultValue: { summary: "default" } },
    },
    asChild: {
      control: "boolean",
      description:
        "Merge the button's classes and behaviour onto its single child (usually an `<a>`).",
      table: { defaultValue: { summary: "false" } },
    },
    disabled: {
      control: "boolean",
      description: "Removes the button from pointer interaction and dims it.",
      table: { defaultValue: { summary: "false" } },
    },
    type: {
      control: "select",
      options: ["button", "submit", "reset"],
      description:
        "Native button type. Defaults to `button`, so it never submits a form by accident.",
      table: { defaultValue: { summary: "button" } },
    },
    children: { control: "text", description: "Label or label + icon." },
    className: {
      control: false,
      description: "Merged last with `cn()`, so it wins conflicts.",
    },
    onClick: { action: "clicked", description: "Native click handler." },
  },
  args: {
    children: "Save changes",
    variant: "default",
    size: "default",
    disabled: false,
    asChild: false,
  },
} satisfies Meta<typeof Button>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The interactive starting point: change any control and the canvas follows. */
export const Playground: Story = {
  ...source(`import { Button } from "@ttyx/ui-kit";

<Button variant="default" size="default" onClick={save}>
  Save changes
</Button>;`),
};

/** Every documented variant, in the size the grammar gives a control of that kind. */
export const Variants: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button>default</Button>
      <Button variant="neutral">neutral</Button>
      <Button variant="outline">outline</Button>
      <Button variant="secondary">secondary</Button>
      <Button variant="ghost">ghost</Button>
      <Button variant="destructive">destructive</Button>
      <Button variant="info">info</Button>
      <Button variant="chip" aria-pressed>
        chip (pressed)
      </Button>
      <Button variant="chip">chip</Button>
      <Button variant="link">link</Button>
    </div>
  ),
  ...source(`<>
  <Button>default</Button>
  <Button variant="neutral">neutral</Button>
  <Button variant="outline">outline</Button>
  <Button variant="secondary">secondary</Button>
  <Button variant="ghost">ghost</Button>
  <Button variant="destructive">destructive</Button>
  <Button variant="info">info</Button>
  <Button variant="chip" aria-pressed>chip (pressed)</Button>
  <Button variant="link">link</Button>
</>`),
};

/** `aria-pressed` latches the active look: the toggle stays pressed-looking. */
export const Pressed: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button aria-pressed>default</Button>
      <Button variant="neutral" aria-pressed>
        neutral
      </Button>
      <Button variant="outline" aria-pressed>
        outline
      </Button>
      <Button variant="ghost" aria-pressed>
        ghost
      </Button>
      <Button variant="ghost">ghost (rest)</Button>
    </div>
  ),
  ...source(`<Button aria-pressed>default</Button>
<Button variant="neutral" aria-pressed>neutral</Button>
<Button variant="outline" aria-pressed>outline</Button>
<Button variant="ghost" aria-pressed>ghost</Button>
<Button variant="ghost">ghost (rest)</Button>`),
};

/** The four heights plus the icon square. */
export const Sizes: Story = {
  render: () => (
    <div className="flex flex-wrap items-center gap-3">
      <Button size="xs">xs</Button>
      <Button size="sm">sm</Button>
      <Button>default</Button>
      <Button size="lg">lg</Button>
      <Button size="icon" aria-label="Close">
        ✕
      </Button>
    </div>
  ),
  ...source(`<Button size="xs">xs</Button>
<Button size="sm">sm</Button>
<Button>default</Button>
<Button size="lg">lg</Button>
<Button size="icon" aria-label="Close">✕</Button>`),
};

/** A loading action keeps its width: swap the label for a spinner and disable it. */
export const Loading: Story = {
  render: () => (
    <div className="flex items-center gap-3">
      <Button disabled aria-busy="true">
        <span
          className="size-3 animate-spin rounded-full border-2 border-current border-t-transparent"
          aria-hidden
        />
        Saving…
      </Button>
      <Button variant="outline" disabled>
        Cancel
      </Button>
    </div>
  ),
  ...source(`<Button disabled aria-busy="true">
  <Spinner aria-hidden />
  Saving…
</Button>`),
};

export const Disabled: Story = {
  args: { children: "Cannot save", disabled: true },
  ...source(`<Button disabled>Cannot save</Button>`),
};

/** `asChild` merges the button's classes and behaviour onto another element. */
export const AsChild: Story = {
  render: () => (
    <Button asChild variant="outline">
      <a href="#sessions">Open sessions</a>
    </Button>
  ),
  ...source(`<Button asChild variant="outline">
  <a href="/sessions">Open sessions</a>
</Button>`),
};

export const WithIcon: Story = {
  render: () => (
    <div className="flex gap-3">
      <Button>
        <span aria-hidden>⌘</span> Command palette
      </Button>
      <Button variant="destructive">Delete</Button>
    </div>
  ),
  ...source(`<Button>
  <CommandIcon aria-hidden /> Command palette
</Button>
<Button variant="destructive">Delete</Button>`),
};
