import type { Meta, StoryObj } from "@storybook/react";

import { Button } from "../../src/components/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../../src/components/dialog";
import { UiKitProvider, useUiKitStrings } from "../../src/i18n";
import { HoverActionRow } from "../../src/surfaces/hover-action-row";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/UiKitProvider",
  component: UiKitProvider,
  tags: ["autodocs"],
  parameters: docs(
    "The seam between the kit and the app: English strings, text direction, and the app-wide scrollbar preference. Every hook falls back to the English defaults with no provider at all, so the kit works in a test render and in Storybook without configuration. `strings` is a shallow merge per group; a group's nested record is replaced whole.",
    `import { UiKitProvider } from "@ttyx/ui-kit";

<UiKitProvider
  strings={{ close: "Schließen", gitView: { commit: "Committen" } }}
  direction="ltr"
  alwaysShowScrollbars={false}
>
  <App />
</UiKitProvider>;`,
  ),
  argTypes: {
    strings: {
      control: false,
      description:
        "Partial overrides merged over the English defaults. Groups (`tabs`, `errorBoundary`, `fileView`, `gitView`, `editor`) merge per key.",
    },
    direction: {
      control: "inline-radio",
      options: ["ltr", "rtl"],
      description:
        "Text direction. Also set `dir` on the root element so the CSS utilities flip.",
      table: { defaultValue: { summary: '"ltr"' } },
    },
    alwaysShowScrollbars: {
      control: "boolean",
      description:
        "Default for `OverlayScrollbar` visibility; a per-component `alwaysVisible` overrides it.",
      table: { defaultValue: { summary: "false" } },
    },
    children: { control: false, description: "The application tree." },
  },
  args: { direction: "ltr", alwaysShowScrollbars: false },
} satisfies Meta<typeof UiKitProvider>;

export default meta;
type Story = StoryObj<typeof meta>;

function CloseLabel() {
  const strings = useUiKitStrings();
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button>Open</Button>
      </DialogTrigger>
      <DialogContent className="max-w-xs">
        <DialogHeader>
          <DialogTitle>{strings.close}</DialogTitle>
        </DialogHeader>
        <p className="typography-meta text-muted-foreground">
          The cross is labelled from the provider, not the source.
        </p>
      </DialogContent>
    </Dialog>
  );
}

/** No provider at all still renders English. */
export const EnglishDefaults: Story = {
  render: () => <CloseLabel />,
  ...source(`// No provider needed for the defaults
<CloseLabel />`),
};

/** Overrides are partial: anything not given keeps its English default. The
 *  grouped panels also merge per key. */
export const Overrides: Story = {
  render: () => (
    <UiKitProvider
      strings={{
        close: "Schließen",
        cancel: "Abbrechen",
        increase: "Erhöhen",
        decrease: "Verringern",
        errorBoundary: { title: "Etwas ist schiefgelaufen" },
      }}
    >
      <CloseLabel />
    </UiKitProvider>
  ),
  ...source(`<UiKitProvider
  strings={{
    close: "Schließen",
    cancel: "Abbrechen",
    errorBoundary: { title: "Etwas ist schiefgelaufen" },
  }}
>
  <App />
</UiKitProvider>`),
};

/** The direction flag mirrors the start/end utilities and the action mask. */
export const RightToLeft: Story = {
  render: () => (
    <UiKitProvider direction="rtl">
      <div dir="rtl" className="w-72">
        <HoverActionRow
          actions={
            <Button size="xs" variant="ghost">
              ⋮
            </Button>
          }
          meta="3 د"
          selected
        >
          جلسة فرعية
        </HoverActionRow>
        <HoverActionRow
          actions={
            <Button size="xs" variant="ghost">
              ⋮
            </Button>
          }
          meta="9 د"
        >
          جلسة أخرى
        </HoverActionRow>
      </div>
    </UiKitProvider>
  ),
  ...source(`<UiKitProvider direction="rtl">
  <div dir="rtl"><App /></div>
</UiKitProvider>`),
};

/** The scrollbar preference is a provider default, not a global mutation. */
export const Scrollbars: Story = {
  render: () => (
    <UiKitProvider alwaysShowScrollbars>
      <p className="typography-meta text-muted-foreground">
        Every overlay scrollbar in this subtree starts pinned; pass
        `alwaysVisible={false}` to one to opt out.
      </p>
    </UiKitProvider>
  ),
  ...source(`<UiKitProvider alwaysShowScrollbars>
  <App />
</UiKitProvider>`),
};
