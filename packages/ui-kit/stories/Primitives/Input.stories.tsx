import type { Meta, StoryObj } from "@storybook/react";
import { useState } from "react";

import { Button } from "../../src/components/button";
import { Input } from "../../src/components/input";
import { docs, source } from "../lib/story-docs";

const meta = {
  title: "Primitives/Input",
  component: Input,
  tags: ["autodocs"],
  parameters: docs(
    'A single-line text field. The raised edge turns into the focus ring (`oc-field`), validation is `aria-invalid`, and the height follows the context: `default` (h-8) for forms and dialogs, `compact` (h-7) beside `size="sm"` buttons and compact dropdown triggers. With `actions`, inline controls (a query\u2019s flag toggles, a clear button) render inside the field\u2019s trailing end and the chrome moves onto a control box around both.',
    `import { Input } from "@ttyx/ui-kit";

<Input aria-label="Session name" placeholder="Filter sessions" />;`,
  ),
  argTypes: {
    inputSize: {
      control: "inline-radio",
      options: ["default", "compact"],
      description:
        "Height. Named apart from the native numeric `size` attribute.",
      table: { defaultValue: { summary: "default" } },
    },
    variant: {
      control: "inline-radio",
      options: ["info", "error", "warn", "rainbow"],
      description:
        "Focus border tint. Resting fields stay neutral; while focused, `info`, `error` and `warn` recolour the edge with the status token and `rainbow` paints a hue cycle. Decoration, never feedback — aria-invalid still wins.",
    },
    type: {
      control: "select",
      options: ["text", "search", "email", "password", "url", "tel"],
      description:
        "Native input type. File inputs keep the native picker styling.",
      table: { defaultValue: { summary: "text" } },
    },
    placeholder: {
      control: "text",
      description: "Hint shown while empty; never a substitute for a label.",
    },
    disabled: {
      control: "boolean",
      description: "Dims the field and removes it from interaction.",
    },
    "aria-invalid": {
      control: "boolean",
      description:
        "Recolours the raised edge and announces the field as invalid.",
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
        "Message rendered under the field. It marks the input invalid and describes it, so the edge, the announcement and the text cannot drift apart.",
    },
    actions: {
      control: false,
      description:
        "Controls rendered inside the field's trailing end — for a query's flag toggles (match case, whole word, regex) or a clear button. The raised edge moves onto a control box and `className` moves with it, so the input and its actions size as one unit; `ref` and the aria wiring stay on the `<input>`.",
    },
    "aria-label": {
      control: "text",
      description: "Accessible name when no visible `<label>` is present.",
    },
    className: {
      control: false,
      description: "Merged last with `cn()`; a consumer class wins conflicts.",
    },
    onChange: {
      action: "changed",
      description:
        "Native change handler; the field is uncontrolled unless you pass `value`.",
    },
  },
  args: {
    placeholder: "Filter sessions",
    inputSize: "default",
    type: "text",
    disabled: false,
    "aria-label": "Filter",
  },
} satisfies Meta<typeof Input>;

export default meta;
type Story = StoryObj<typeof meta>;

/** The interactive starting point: every documented prop is a control. */
export const Playground: Story = {
  ...source(`<Input
  aria-label="Filter"
  placeholder="Filter sessions"
  inputSize="default"
/>`),
};

/** Two heights: h-8 for forms and dialogs, h-7 (compact) beside compact triggers. */
export const Sizes: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <Input placeholder="default" aria-label="Default" />
      <Input inputSize="compact" placeholder="compact" aria-label="Compact" />
    </div>
  ),
  ...source(`<Input aria-label="Default" placeholder="default" />
<Input aria-label="Compact" placeholder="compact" inputSize="compact" />`),
};

/** Focus and aria-invalid recolour the raised edge; hover tints the fill. */
export const States: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <Input placeholder="focused" aria-label="Focused" autoFocus />
      <Input
        placeholder="invalid"
        aria-label="Invalid"
        invalid
        defaultValue="nope"
      />
      <Input placeholder="disabled" aria-label="Disabled" disabled />
      <Input
        placeholder="with a value"
        aria-label="Filled"
        defaultValue="ttyx"
      />
    </div>
  ),
  ...source(`<Input aria-label="Focused" autoFocus />
<Input aria-label="Invalid" defaultValue="nope" invalid />
<Input aria-label="Disabled" disabled />
<Input aria-label="Filled" defaultValue="ttyx" />`),
};

/** Focus only: a `variant` recolours the focused edge, leaving resting fields
    neutral. Click or tab into each field to see `info`, `error`, `warn` and
    the `rainbow` hue cycle. */
export const Variants: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <Input
        variant="info"
        placeholder="info"
        aria-label="Info variant"
      />
      <Input
        variant="error"
        placeholder="error"
        aria-label="Error variant"
      />
      <Input
        variant="warn"
        placeholder="warn"
        aria-label="Warn variant"
      />
      <Input
        variant="rainbow"
        placeholder="rainbow"
        aria-label="Rainbow variant"
      />
    </div>
  ),
  ...source(`<Input aria-label="Info variant" placeholder="info" variant="info" />
<Input aria-label="Error variant" placeholder="error" variant="error" />
<Input aria-label="Warn variant" placeholder="warn" variant="warn" />
<Input aria-label="Rainbow variant" placeholder="rainbow" variant="rainbow" />`),
};

/** The usual form row: hand-rolled label and hint, when no `FormField` wraps it. */
export const WithLabel: Story = {
  render: () => (
    <label className="flex w-72 flex-col gap-1">
      <span className="typography-ui-label">Session name</span>
      <Input defaultValue="ttyx-1" aria-describedby="session-name-hint" />
      <span
        id="session-name-hint"
        className="typography-meta text-muted-foreground"
      >
        Shown in the sidebar and the tab.
      </span>
    </label>
  ),
  ...source(`<label className="flex flex-col gap-1">
  <span className="typography-ui-label">Session name</span>
  <Input defaultValue="ttyx-1" aria-describedby="session-name-hint" />
  <span id="session-name-hint" className="typography-meta text-muted-foreground">
    Shown in the sidebar and the tab.
  </span>
</label>`),
};

/** Flag toggles for a query: match case, whole word, regex — the VS Code find grammar. */
export const Actions: Story = {
  render: function FlagToggles() {
    const [flags, setFlags] = useState({
      matchCase: false,
      wholeWord: false,
      regex: true,
    });
    const toggle = (key: keyof typeof flags) =>
      setFlags((current) => ({ ...current, [key]: !current[key] }));
    const flagCheck = (
      key: keyof typeof flags,
      label: string,
      title: string,
    ) => (
      <Button
        variant="ghost"
        size="xs"
        aria-pressed={flags[key]}
        title={title}
        onClick={() => toggle(key)}
      >
        {label}
      </Button>
    );
    return (
      <div className="flex w-72 flex-col gap-3">
        <Input
          inputSize="compact"
          defaultValue="session"
          aria-label="Search with flags"
          actions={
            <>
              {flagCheck("matchCase", "Aa", "Match case")}
              {flagCheck("wholeWord", "Ab", "Match whole word")}
              {flagCheck("regex", ".*", "Use regular expression")}
            </>
          }
        />
        <Input
          defaultValue="a longer query, runaway"
          aria-label="Search (default size)"
          actions={flagCheck("regex", ".*", "Use regular expression")}
        />
      </div>
    );
  },
  ...source(`<Input
  aria-label="Search with flags"
  defaultValue="session"
  inputSize="compact"
  actions={
    <>
      <Button variant="chip" size="xs" aria-pressed={matchCase} title="Match case" onClick={toggleCase}>
        Aa
      </Button>
      <Button variant="chip" size="xs" aria-pressed={wholeWord} title="Match whole word" onClick={toggleWord}>
        Ab
      </Button>
      <Button variant="chip" size="xs" aria-pressed={regex} title="Use regular expression" onClick={toggleRegex}>
        .*
      </Button>
    </>
  }
/>`),
};

/** A lone field carries its own message: no `FormField` needed. */
export const WithValidationMessage: Story = {
  render: () => (
    <div className="flex w-72 flex-col gap-3">
      <Input
        aria-label="Filter"
        defaultValue="["
        validationMessage="Not a valid pattern."
      />
      <Input aria-label="Filter" defaultValue="sessions" />
    </div>
  ),
  ...source(
    `<Input aria-label="Filter" defaultValue="[" validationMessage="Not a valid pattern." />`,
  ),
};

export const Default: Story = {
  args: { placeholder: "Filter sessions", "aria-label": "Filter" },
  ...source(`<Input placeholder="Filter sessions" aria-label="Filter" />`),
};
