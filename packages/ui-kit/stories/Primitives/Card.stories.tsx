import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../../src/components/card";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Card",
  component: Card,
  tags: ["autodocs"],
  parameters: docs(
    "An elevated face for grouped content. `Card` owns the border, tinted fill and padding; `CardHeader`, `CardTitle` and `CardContent` are the compound parts. The card is a `<div>` (or the semantic element you pass through), so change the element when the content calls for it.",
    `import { Card, CardContent, CardHeader, CardTitle } from "@ttyx/ui-kit";

<Card>
  <CardHeader>
    <CardTitle>Snapshots</CardTitle>
  </CardHeader>
  <CardContent>A card is an elevated face.</CardContent>
</Card>;`,
  ),
  argTypes: {
    className: {
      control: false,
      description: "Merged last with `cn()`; a consumer class wins conflicts.",
    },
    children: {
      control: false,
      description: "Usually a `CardHeader` plus `CardContent`.",
    },
  },
} satisfies Meta<typeof Card>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  render: () => (
    <Card className="w-80">
      <CardHeader>
        <CardTitle>Snapshots</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="typography-meta text-muted-foreground">
          A card is an elevated face: the border, the tinted fill and the
          hairline all come from tokens.
        </p>
      </CardContent>
    </Card>
  ),
  ...source(`<Card className="w-80">
  <CardHeader>
    <CardTitle>Snapshots</CardTitle>
  </CardHeader>
  <CardContent>
    <p className="typography-meta text-muted-foreground">
      A card is an elevated face: the border, the tinted fill and the hairline all come from tokens.
    </p>
  </CardContent>
</Card>`),
};

/** A consumer class wins the conflict instead of doubling up utilities. */
export const Overridden: Story = {
  render: () => (
    <Card className="w-80 rounded-none gap-2 py-3">
      <CardHeader>
        <CardTitle>rounded-none wins</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="typography-meta text-muted-foreground">
          tailwind-merge drops the default rounded-xl.
        </p>
      </CardContent>
    </Card>
  ),
  ...source(`<Card className="rounded-none gap-2 py-3">
  <CardHeader><CardTitle>rounded-none wins</CardTitle></CardHeader>
  <CardContent>tailwind-merge drops the default rounded-xl.</CardContent>
</Card>`),
};

export const WithAction: Story = {
  render: () => (
    <Card className="w-80">
      <CardHeader>
        <CardTitle>Worktree</CardTitle>
      </CardHeader>
      <CardContent className="flex gap-2">
        <Button size="sm">Open</Button>
        <Button size="sm" variant="outline">
          Remove
        </Button>
      </CardContent>
    </Card>
  ),
  ...source(`<Card>
  <CardHeader><CardTitle>Worktree</CardTitle></CardHeader>
  <CardContent className="flex gap-2">
    <Button size="sm">Open</Button>
    <Button size="sm" variant="outline">Remove</Button>
  </CardContent>
</Card>`),
};

/** Header action: `CardHeader` switches to a two-column grid when a
 *  `data-slot="card-action"` sibling is present. */
export const HeaderAction: Story = {
  render: () => (
    <Card className="w-80">
      <CardHeader>
        <CardTitle>Draft note</CardTitle>
        <Button size="xs" variant="ghost" data-slot="card-action">
          Edit
        </Button>
      </CardHeader>
      <CardContent className="typography-meta text-muted-foreground">
        Last saved 3 minutes ago.
      </CardContent>
    </Card>
  ),
  ...source(`<Card>
  <CardHeader>
    <CardTitle>Draft note</CardTitle>
    <Button size="xs" variant="ghost" data-slot="card-action">Edit</Button>
  </CardHeader>
  <CardContent>Last saved 3 minutes ago.</CardContent>
</Card>`),
};
