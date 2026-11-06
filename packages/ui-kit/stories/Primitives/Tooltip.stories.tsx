import type { Meta, StoryObj } from "@storybook/react";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../../src/components/tooltip";
import { Icon } from "../../src/icon/Icon";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Tooltip",
  component: Tooltip,
  tags: ["autodocs"],
  parameters: docs(
    "A short label that appears on hover or focus-visible, and on a long press on touch. Wrap a group in `TooltipProvider` so moving between triggers is instant. `TooltipContent` takes `side`, `align`, `sideOffset` and `showArrow`. A tooltip supplements a name; it never replaces the control's accessible label.",
    `import { Tooltip, TooltipContent, TooltipTrigger, Button } from "@ttyx/ui-kit";

<Tooltip>
  <TooltipTrigger asChild>
    <Button size="icon" aria-label="Reconnect"><Icon name="restart" /></Button>
  </TooltipTrigger>
  <TooltipContent>Reconnect</TooltipContent>
</Tooltip>;`,
    { subcomponents: { TooltipTrigger, TooltipContent, TooltipProvider } },
  ),
  argTypes: {
    delayDuration: {
      control: "number",
      description:
        "Delay before opening, in milliseconds. The provider's delay is the default.",
      table: { defaultValue: { summary: "0 from the provider" } },
    },
    open: { control: "boolean", description: "Controlled visibility." },
    defaultOpen: {
      control: "boolean",
      description: "Visibility when uncontrolled.",
    },
    onOpenChange: {
      action: "openChanged",
      description: "Called with the next visibility.",
    },
    children: {
      control: false,
      description: "A `TooltipTrigger` and `TooltipContent`.",
    },
  },
  args: { delayDuration: 0, defaultOpen: false },
} satisfies Meta<typeof Tooltip>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The provider groups the delays; moving between grouped tooltips is instant. */
export const Grouped: Story = {
  render: () => (
    <TooltipProvider>
      <div className="flex gap-4">
        {(["Reconnect", "Detach", "Kill"] as const).map((label) => (
          <Tooltip key={label}>
            <TooltipTrigger asChild>
              <span className="oc-raised flex size-8 items-center justify-center rounded-md border">
                <Icon name="restart" className="size-4" />
              </span>
            </TooltipTrigger>
            <TooltipContent>{label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </TooltipProvider>
  ),
  ...source(`<TooltipProvider>
  <Tooltip>
    <TooltipTrigger asChild>
      <Button size="icon" aria-label="Reconnect"><Icon name="restart" /></Button>
    </TooltipTrigger>
    <TooltipContent>Reconnect</TooltipContent>
  </Tooltip>
</TooltipProvider>`),
};

export const WithArrow: Story = {
  render: () => (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <button type="button" className="typography-ui-label underline">
          Hover
        </button>
      </TooltipTrigger>
      <TooltipContent showArrow side="bottom">
        An arrow points back at the trigger
      </TooltipContent>
    </Tooltip>
  ),
  ...source(
    `<TooltipContent showArrow side="bottom">An arrow points back at the trigger</TooltipContent>`,
  ),
};

export const Sides: Story = {
  render: () => (
    <div className="flex gap-6 p-8">
      {(["top", "right", "bottom", "left"] as const).map((side) => (
        <Tooltip key={side} delayDuration={0}>
          <TooltipTrigger asChild>
            <button
              type="button"
              className="oc-raised rounded-md border px-3 py-1 typography-ui-label"
            >
              {side}
            </button>
          </TooltipTrigger>
          <TooltipContent side={side}>Placed {side}</TooltipContent>
        </Tooltip>
      ))}
    </div>
  ),
  ...source(`<TooltipContent side="top">Placed top</TooltipContent>
<TooltipContent side="right">Placed right</TooltipContent>
<TooltipContent side="bottom">Placed bottom</TooltipContent>
<TooltipContent side="left">Placed left</TooltipContent>`),
};

/** Touch: a long press opens it, and the click that follows is swallowed. */
export const LongPress: Story = {
  render: () => (
    <Tooltip delayDuration={0}>
      <TooltipTrigger asChild>
        <button
          type="button"
          className="oc-raised rounded-md border px-3 py-1 typography-ui-label"
        >
          Press and hold on touch
        </button>
      </TooltipTrigger>
      <TooltipContent>Held for 600ms</TooltipContent>
    </Tooltip>
  ),
  ...source(`<Tooltip>
  <TooltipTrigger asChild><Button>Press and hold on touch</Button></TooltipTrigger>
  <TooltipContent>Held for 600ms</TooltipContent>
</Tooltip>`),
};

/** An icon-only control: the visible glyph, an `aria-label` for screen
 *  readers, and the same words in the tooltip. */
export const IconButton: Story = {
  render: () => (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label="Close panel"
          className="oc-raised rounded-md border p-2"
        >
          <Icon name="close" className="size-4" />
        </button>
      </TooltipTrigger>
      <TooltipContent>Close panel</TooltipContent>
    </Tooltip>
  ),
  ...source(`<Tooltip>
  <TooltipTrigger asChild>
    <Button size="icon" aria-label="Close panel"><Icon name="close" /></Button>
  </TooltipTrigger>
  <TooltipContent>Close panel</TooltipContent>
</Tooltip>`),
};
