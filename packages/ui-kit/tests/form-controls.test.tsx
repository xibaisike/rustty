// Form controls (change add-ui-kit task 4.3). The "checkbox inside a clickable
// parent" case is ported from openchamber/packages/ui/src/components/ui/
// checkbox.test.tsx (bun:test + happy-dom -> vitest + jsdom); the keyboard and
// focus cases cover spec "Primitive API and Behavior Parity".
import * as React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test, vi } from "vitest";

import { UiKitProvider } from "../src/i18n";
import { Checkbox } from "../src/components/checkbox";
import { Input } from "../src/components/input";
import { Radio } from "../src/components/radio";
import { Switch } from "../src/components/switch";
import { Textarea } from "../src/components/textarea";

describe("Input", () => {
  it("carries the raised field grammar and the documented sizes", () => {
    const { container, unmount } = render(<Input placeholder="Search" />);
    const input = container.querySelector("input")!;
    expect(input.className).toContain("oc-raised");
    expect(input.className).toContain("oc-field");
    expect(input.className).toContain("oc-surface-elevated");
    expect(input.className).toContain("h-8");
    unmount();

    const compact = render(<Input inputSize="compact" />);
    expect(compact.container.querySelector("input")!.className).toContain("h-7");
  });

  it("stays out of the layout when disabled", () => {
    const { container } = render(<Input disabled />);
    const input = container.querySelector("input")!;
    expect(input).toBeDisabled();
    expect(input.className).toContain("disabled:cursor-not-allowed");
  });

  it("keeps spell check and autofill off, the upstream default", () => {
    const { container } = render(<Input />);
    const input = container.querySelector("input")!;
    expect(input.getAttribute("spellcheck")).toBe("false");
    expect(input.getAttribute("autocomplete")).toBe("off");
  });

  it("carries the focus variant on the field and the actions box", () => {
    const { container, unmount } = render(<Input variant="warn" />);
    expect(container.querySelector("input")!).toHaveAttribute(
      "data-variant",
      "warn",
    );
    unmount();

    const withActions = render(
      <Input variant="rainbow" actions={<button type="button">Aa</button>} />,
    );
    expect(
      withActions.container.querySelector<HTMLElement>(
        "[data-slot='input-control']",
      )!,
    ).toHaveAttribute("data-variant", "rainbow");
    withActions.unmount();

    const plain = render(<Input />);
    expect(plain.container.querySelector("input")!).not.toHaveAttribute(
      "data-variant",
    );
  });
});

describe("Input actions", () => {
  const flag = <button type="button">Aa</button>;

  it("keeps the bare DOM until actions are given", () => {
    const { container } = render(<Input placeholder="plain" />);
    expect(container.querySelector("[data-slot='input-control']")).toBeNull();
    const input = container.querySelector("input")!;
    expect(input.className).toContain("oc-field");
  });

  it("draws the field chrome on a control box and sizes it with className", () => {
    const { container } = render(<Input className="w-52" actions={flag} />);
    const box = container.querySelector<HTMLElement>("[data-slot='input-control']")!;
    expect(box.className).toContain("oc-raised");
    expect(box.className).toContain("oc-field");
    expect(box.className).toContain("w-52");
    const input = container.querySelector("input")!;
    expect(input.className).not.toContain("oc-field");
    expect(input.className).not.toContain("w-52");
    expect(container.querySelector("[data-slot='input-actions']")!.textContent).toBe("Aa");
  });

  it("focuses the field from the box chrome but never hijacks an action's click", async () => {
    const user = userEvent.setup();
    const onPress = vi.fn();
    const { container } = render(
      <Input actions={<button type="button" onClick={onPress}>Aa</button>} />,
    );
    const chrome = container.querySelector<HTMLElement>("[data-slot='input-actions']")!;
    const input = container.querySelector("input")!;

    await user.click(chrome); // the gap around the buttons
    expect(input).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Aa" }));
    expect(onPress).toHaveBeenCalledTimes(1);
    expect(input).not.toHaveFocus();
  });

  it("carries the invalid edge on the box while the input keeps aria-invalid", () => {
    const { container } = render(
      <Input aria-label="Query" invalid validationMessage="Bad pattern." actions={flag} />,
    );
    const box = container.querySelector<HTMLElement>("[data-slot='input-control']")!;
    expect(box).toHaveAttribute("data-invalid");
    const input = container.querySelector("input")!;
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(container.querySelector("[data-slot='input-field']")).toHaveTextContent("Bad pattern.");
  });

  it("still points the ref at the inner input and dims disabled through the box", () => {
    const ref = React.createRef<HTMLInputElement>();
    const { container } = render(<Input ref={ref} disabled actions={flag} />);
    expect(ref.current?.tagName).toBe("INPUT");
    expect(ref.current).toBeDisabled();
    const box = container.querySelector<HTMLElement>("[data-slot='input-control']")!;
    expect(box.className).toContain("has-[input:disabled]:opacity-50");
  });
});

describe("Textarea", () => {
  it("labels the resize handle from the provider, English by default", () => {
    render(<Textarea defaultValue="note" />);
    expect(screen.getByRole("separator")).toHaveAccessibleName("Resize textarea");
  });

  it("takes the handle label from provider overrides", () => {
    render(
      <UiKitProvider strings={{ resizeHandle: "改变大小" }}>
        <Textarea />
      </UiKitProvider>,
    );
    expect(screen.getByRole("separator")).toHaveAccessibleName("改变大小");
  });

  it("renders the compound wrapper, or a bare field in simple mode", () => {
    const compound = render(<Textarea />);
    expect(compound.container.querySelector("[data-textarea-footer]")).not.toBeNull();
    expect(compound.container.querySelector("textarea")!.className).toContain("min-h-[82px]");
    compound.unmount();

    const simple = render(<Textarea simple />);
    const field = simple.container.querySelector("textarea")!;
    expect(field.className).toContain("field-sizing-content");
    expect(simple.container.querySelector("[data-textarea-footer]")).toBeNull();
  });

  it("focuses the field when the wrapper chrome is clicked", async () => {
    const user = userEvent.setup();
    const { container } = render(<Textarea />);
    const footer = container.querySelector("[data-textarea-footer]") as HTMLElement;

    await user.click(footer);

    expect(container.querySelector("textarea")).toHaveFocus();
  });

  it("marks an errored field and dims a disabled one", () => {
    const { container } = render(<Textarea hasError disabled />);
    expect(container.querySelector("[data-invalid='true'], [data-invalid]") as HTMLElement).toBeTruthy();
    expect(container.querySelector("textarea")).toBeDisabled();
    expect((container.firstChild as HTMLElement).className).toContain("has-[textarea:disabled]:opacity-50");
  });
});

describe("Checkbox", () => {
  // Ported shape: a controlled checkbox nested in a clickable parent row. The
  // checkbox consumes the click, so the row must not toggle the same value.
  function Row({ on, onChange, parentClicks }: { on: boolean; onChange: (next: boolean) => void; parentClicks: () => void }) {
    return (
      <button type="button" onClick={() => { parentClicks(); onChange(!on); }}>
        <Checkbox checked={on} onChange={onChange} ariaLabel="Draft" />
        Draft
      </button>
    );
  }

  it("toggles once and never reaches a clickable parent", () => {
    const parentClicks = vi.fn();
    const seen: boolean[] = [];
    const Host = () => {
      const [on, setOn] = React.useState(false);
      seen.push(on);
      return <Row on={on} onChange={setOn} parentClicks={parentClicks} />;
    };

    const { container } = render(<Host />);
    fireEvent.click(container.querySelector<HTMLElement>('[role="checkbox"]')!);

    expect(parentClicks).not.toHaveBeenCalled();
    expect(seen.at(-1)).toBe(true);
  });

  it("toggles from the keyboard and reports ARIA state", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<Checkbox checked={false} onChange={onChange} ariaLabel="Watch" />);
    const box = container.querySelector<HTMLElement>('[role="checkbox"]')!;

    await user.click(box);
    expect(onChange).toHaveBeenLastCalledWith(true);

    box.focus();
    await user.keyboard(" ");
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(box.getAttribute("aria-label")).toBe("Watch");
  });

  it("shows the indeterminate glyph instead of the check", () => {
    const { container } = render(<Checkbox checked indeterminate onChange={() => {}} ariaLabel="Mixed" />);
    const use = container.querySelector("use");

    expect(use!.getAttribute("href")).toBe("#kit-subtract");
  });

  it("refuses interaction when disabled", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<Checkbox checked={false} onChange={onChange} disabled ariaLabel="Locked" />);

    await user.click(container.querySelector('[role="checkbox"]')!);

    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("Radio", () => {
  it("selects on click and exposes radio semantics", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<Radio checked={false} onChange={onChange} ariaLabel="Fast" />);
    const node = container.querySelector<HTMLElement>('[role="radio"]')!;

    await user.click(node);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(node.getAttribute("aria-checked")).toBe("false");
  });

  it("activates with Space and Enter", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<Radio checked={false} onChange={onChange} />);
    const node = container.querySelector<HTMLElement>('[role="radio"]')!;

    node.focus();
    await user.keyboard(" ");
    await user.keyboard("{Enter}");

    expect(onChange).toHaveBeenCalledTimes(2);
  });

  it("stays inert once checked or disabled", async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    const first = render(<Radio checked onChange={onChange} />);
    await user.click(first.container.querySelector('[role="radio"]')!);
    expect(onChange).not.toHaveBeenCalled();

    first.unmount();
    const disabled = render(<Radio checked={false} onChange={onChange} disabled />);
    expect(disabled.container.querySelector("[role='radio']")).toBeDisabled();
    disabled.unmount();
  });
});

describe("Switch", () => {
  it("renders a headless switch and toggles through it", async () => {
    const onCheckedChange = vi.fn();
    const user = userEvent.setup();
    const { container } = render(<Switch onCheckedChange={onCheckedChange} aria-label="Verbose" />);
    const node = container.querySelector<HTMLElement>('[role="switch"]')!;

    await user.click(node);
    expect(onCheckedChange.mock.calls.at(-1)![0]).toBe(true);

    node.focus();
    await user.keyboard(" ");
    expect(onCheckedChange).toHaveBeenCalledTimes(2);
  });

  it("shows a spinning loader and marks itself busy while loading", () => {
    const { container } = render(<Switch loading aria-label="Syncing" />);
    const root = container.querySelector<HTMLElement>('[role="switch"]')!;

    expect(root).toHaveAttribute("aria-busy", "true");
    expect(container.querySelector("use")!.getAttribute("href")).toBe("#kit-loader");
    expect(container.querySelector("svg")!.getAttribute("class")).toContain("animate-spin");
  });

  it("mirrors the thumb travel in a right-to-left layout", () => {
    const { container } = render(<Switch aria-label="RTL" />);
    const thumb = container.querySelector('[data-slot="switch-thumb"]') ?? container.querySelector(".pointer-events-none")!;

    expect(thumb.className).toContain("rtl:data-[checked]:-translate-x-4");
  });

  test("checked styling is derived from the primary token", () => {
    const { container } = render(<Switch defaultChecked aria-label="On" />);
    expect(container.querySelector('[role="switch"]')!.className).toContain("data-[checked]:bg-primary");
  });
});
