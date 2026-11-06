import type { Meta, StoryObj } from "@storybook/react";

import { Textarea } from "../../src/components/textarea";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Textarea",
  component: Textarea,
  tags: ["autodocs"],
  parameters: docs(
    "A multiline field in two forms. The default is the compound field: the body plus a footer row carrying the resize handle (and an optional `endSlot`). `simple` renders the bare textarea when the caller owns the container. Long content scrolls with the kit's overlay thumb and can fade its edges.",
    `import { Textarea } from "@ttyx/ui-kit";

<Textarea aria-label="Note" defaultValue="A note that stays in the panel." />;`,
  ),
  argTypes: {
    simple: {
      control: "boolean",
      description:
        "Render the bare textarea without the compound wrapper and resize handle.",
      table: { defaultValue: { summary: "false" } },
    },
    hasError: {
      control: "boolean",
      description:
        "Recolours the edge as invalid. The upstream flag; `invalid` is its twin.",
      table: { defaultValue: { summary: "false" } },
    },
    invalid: {
      control: "boolean",
      description:
        "Boolean shorthand for `aria-invalid`; also set for you by a validating field or a `validationMessage`.",
      table: { defaultValue: { summary: "false" } },
    },
    validationMessage: {
      control: "text",
      description:
        "Message rendered under the field. It marks the textarea invalid and describes it, so the edge, the announcement and the text cannot drift apart.",
    },
    disabled: {
      control: "boolean",
      description: "Dims the field and prevents editing.",
    },
    fillContainer: {
      control: "boolean",
      description:
        "Let the field fill its flex parent instead of sizing to content.",
    },
    useScrollShadow: {
      control: "boolean",
      description: "Fade the top/bottom scroll edges.",
    },
    scrollShadowSize: {
      control: "number",
      description: "Height of the fade, in pixels.",
    },
    endSlot: {
      control: false,
      description:
        "Node rendered in the footer's end, typically a character counter.",
    },
    onResizeHeightChange: {
      action: "resized",
      description: "Called after the user drags the resize handle.",
    },
    resizedHeight: {
      control: "number",
      description: "Controlled height owned by the caller.",
    },
    outerClassName: {
      control: false,
      description: "Classes for the compound wrapper.",
    },
    className: {
      control: false,
      description: "Classes for the textarea itself.",
    },
    placeholder: { control: "text", description: "Hint shown while empty." },
  },
  args: {
    simple: false,
    hasError: false,
    disabled: false,
    placeholder: "Write a note…",
    "aria-label": "Note",
  },
} satisfies Meta<typeof Textarea>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Playground: Story = {
  render: (args) => (
    <div className="w-80">
      <Textarea {...args} />
    </div>
  ),
  ...source(`<Textarea aria-label="Note" placeholder="Write a note…" />`),
};

/** The compound field: the body plus a footer row carrying the resize handle. */
export const Default: Story = {
  args: {
    defaultValue: "A note that stays in the panel.",
    "aria-label": "Note",
  },
  ...source(
    `<Textarea aria-label="Note" defaultValue="A note that stays in the panel." />`,
  ),
};

/** Bare field, caller owns the wrapper; sized to content unless it fills. */
export const Simple: Story = {
  args: { simple: true, "aria-label": "Composer", defaultValue: "simple mode" },
  ...source(
    `<Textarea simple aria-label="Composer" defaultValue="simple mode" />`,
  ),
};

export const WithCounter: Story = {
  render: () => (
    <div className="w-80">
      <Textarea
        aria-label="Prompt"
        defaultValue="Short"
        endSlot={
          <span className="typography-micro text-muted-foreground">
            5 / 280
          </span>
        }
      />
    </div>
  ),
  ...source(`<Textarea
  aria-label="Prompt"
  defaultValue={prompt}
  onChange={(event) => setPrompt(event.target.value)}
  endSlot={<span className="typography-micro">{prompt.length} / 280</span>}
/>`),
};

export const States: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <Textarea aria-label="Errored" hasError defaultValue="invalid" />
      <Textarea aria-label="Disabled" disabled defaultValue="not editable" />
      <Textarea
        aria-label="Shadowed"
        useScrollShadow
        fillContainer
        defaultValue="scroll fades"
      />
    </div>
  ),
  ...source(`<Textarea aria-label="Errored" hasError defaultValue="invalid" />
<Textarea aria-label="Disabled" disabled defaultValue="not editable" />
<Textarea aria-label="Shadowed" useScrollShadow fillContainer />`),
};

/** The message sits under the field, outside its edge and its scroll area. */
export const WithValidationMessage: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <Textarea
        aria-label="Note"
        validationMessage="Keep it under 280 characters."
        defaultValue="A note that ran long."
      />
      <Textarea aria-label="Note" defaultValue="A note that fits." />
    </div>
  ),
  ...source(`<Textarea
  aria-label="Note"
  validationMessage="Keep it under 280 characters."
  defaultValue="A note that ran long."
/>`),
};

/** Long content scrolls inside the field; the count keeps it honest. */
export const LongContent: Story = {
  render: () => (
    <div className="w-80">
      <Textarea
        aria-label="Commit message"
        defaultValue={Array.from(
          { length: 18 },
          (_, i) => `line ${i + 1}`,
        ).join("\n")}
        useScrollShadow
        endSlot={
          <span className="typography-micro text-muted-foreground">
            18 lines
          </span>
        }
      />
    </div>
  ),
  ...source(`<Textarea
  aria-label="Commit message"
  defaultValue={message}
  useScrollShadow
  endSlot={<span className="typography-micro">{lines} lines</span>}
/>`),
};
