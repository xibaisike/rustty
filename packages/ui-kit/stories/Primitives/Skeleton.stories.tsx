import type { Meta, StoryObj } from "@storybook/react";

import { Skeleton } from "../../src/components/skeleton";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Skeleton",
  component: Skeleton,
  tags: ["autodocs"],
  parameters: docs(
    "A placeholder for content that is still loading. The pulse is a colour animation on the accent token — nothing moves or shifts layout. Match the real content's shape and size so the swap does not jump.",
    `import { Skeleton } from "@ttyx/ui-kit";

<Skeleton className="h-4 w-40" />;`,
  ),
  argTypes: {
    className: {
      control: "text",
      description:
        "Size and radius live here (e.g. `h-4 w-40`, `h-24 w-64 rounded-xl`).",
    },
  },
} satisfies Meta<typeof Skeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The pulse is a colour animation on the accent token: nothing moves. */
export const Rows: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-2">
      <Skeleton className="h-4 w-40" />
      <Skeleton className="h-4 w-full" />
      <Skeleton className="h-4 w-24" />
    </div>
  ),
  ...source(`<div className="flex flex-col gap-2">
  <Skeleton className="h-4 w-40" />
  <Skeleton className="h-4 w-full" />
  <Skeleton className="h-4 w-24" />
</div>`),
};

export const Block: Story = {
  args: { className: "h-24 w-64 rounded-xl" },
  ...source(`<Skeleton className="h-24 w-64 rounded-xl" />`),
};

/** A list that mirrors the final row anatomy: leading mark, two lines, meta. */
export const ListRows: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      {Array.from({ length: 4 }, (_, i) => (
        <div key={i} className="flex items-center gap-2">
          <Skeleton className="size-7 rounded-md" />
          <div className="flex flex-1 flex-col gap-1">
            <Skeleton className="h-3 w-2/3" />
            <Skeleton className="h-3 w-1/3" />
          </div>
          <Skeleton className="h-3 w-8" />
        </div>
      ))}
    </div>
  ),
  ...source(`<div className="flex items-center gap-2">
  <Skeleton className="size-7 rounded-md" />
  <div className="flex flex-1 flex-col gap-1">
    <Skeleton className="h-3 w-2/3" />
    <Skeleton className="h-3 w-1/3" />
  </div>
  <Skeleton className="h-3 w-8" />
</div>`),
};
