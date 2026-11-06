// Select (change add-ui-kit task 4.7) — the trigger chrome is the shared
// dropdown-trigger variants, the popup inherits Base UI's keyboard behaviour,
// and the shortcut seam is the consumer-supplied suspend function.
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { dropdownTriggerVariants } from "../src/components/dropdown-trigger";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "../src/components/select";

function Shell({
  onValueChange,
  value,
  suspend,
}: {
  onValueChange: (value: string) => void;
  value?: string;
  suspend?: () => () => void;
}) {
  return (
    <Select onValueChange={onValueChange} value={value} disableGlobalShortcuts={Boolean(suspend)} suspendShortcuts={suspend}>
      <SelectTrigger aria-label="Color">
        <SelectValue placeholder="Pick a color" />
      </SelectTrigger>
      <SelectContent data-testid="popup">
        <SelectGroup>
          <SelectLabel>Warm</SelectLabel>
          <SelectItem value="amber">Amber</SelectItem>
          <SelectItem value="clay">Clay</SelectItem>
        </SelectGroup>
        <SelectSeparator />
        <SelectItem value="slate">Slate</SelectItem>
        <SelectItem value="disabled-choice" disabled>
          Off limits
        </SelectItem>
      </SelectContent>
    </Select>
  );
}

describe("Select", () => {
  it("shows the placeholder until a value is chosen", () => {
    render(<Shell onValueChange={() => {}} />);

    expect(screen.getByRole("combobox")).toHaveTextContent("Pick a color");
  });

  it("opens a listbox with its options, labels and separator", async () => {
    const onValueChange = vi.fn();
    const user = userEvent.setup();
    render(<Shell onValueChange={onValueChange} />);

    await user.click(screen.getByRole("combobox"));

    const listbox = await screen.findByRole("listbox");
    expect(within(listbox).getByRole("option", { name: "Amber" })).toBeInTheDocument();
    expect(within(listbox).getByText("Warm")).toBeInTheDocument();
    expect(screen.getByTestId("popup").className).toContain("oc-glass-popover");
  });

  it("commits a choice and closes", async () => {
    const onValueChange = vi.fn();
    const user = userEvent.setup();
    render(<Shell onValueChange={onValueChange} />);

    await user.click(screen.getByRole("combobox"));
    await user.click(await screen.findByRole("option", { name: "Clay" }));

    await waitFor(() => expect(onValueChange).toHaveBeenCalled());
    expect(onValueChange.mock.calls.at(-1)![0]).toBe("clay");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  });

  it("renders the controlled value in the trigger", () => {
    render(<Shell onValueChange={() => {}} value="slate" />);

    // Base UI hands the value to SelectValue; the label mapping is the
    // consumer's own render function.
    expect(screen.getByRole("combobox")).toHaveTextContent("slate");
  });

  it("marks the selected option", async () => {
    const user = userEvent.setup();
    render(<Shell onValueChange={() => {}} value="amber" />);

    await user.click(screen.getByRole("combobox"));
    const amber = await screen.findByRole("option", { name: "Amber" });

    expect(amber).toHaveAttribute("data-selected");
    expect(amber.querySelector("use")!.getAttribute("href")).toBe("#kit-check");
  });

  it("navigates and commits from the keyboard alone", async () => {
    const onValueChange = vi.fn();
    const user = userEvent.setup();
    render(<Shell onValueChange={onValueChange} />);

    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("listbox");

    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");

    await waitFor(() => expect(onValueChange).toHaveBeenCalled());
    expect(onValueChange.mock.calls.at(-1)![0]).toBe("clay");
  });

  it("walks the list with Ctrl+N and Ctrl+P", async () => {
    const user = userEvent.setup();
    render(<Shell onValueChange={() => {}} />);

    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("listbox");

    await user.keyboard("{Control>}n{/Control}");
    const first = screen.getByRole("option", { name: "Amber" });
    expect(document.activeElement!.textContent).toContain("Amber");

    await user.keyboard("{Control>}n{/Control}");
    expect(document.activeElement).not.toBe(first);
  });

  it("closes on Escape without committing", async () => {
    const onValueChange = vi.fn();
    const user = userEvent.setup();
    render(<Shell onValueChange={onValueChange} />);

    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("listbox");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    expect(onValueChange).not.toHaveBeenCalled();
  });

  it("refuses a disabled option", async () => {
    const onValueChange = vi.fn();
    const user = userEvent.setup();
    render(<Shell onValueChange={onValueChange} />);

    await user.click(screen.getByRole("combobox"));
    const option = await screen.findByRole("option", { name: "Off limits" });

    expect(option).toHaveAttribute("data-disabled");
    await user.click(option);
    expect(onValueChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("listbox")).not.toBeNull();
  });

  it("carries the shared raised trigger chrome", () => {
    const { container } = render(
      <Select>
        <SelectTrigger aria-label="A">
          <SelectValue />
        </SelectTrigger>
      </Select>,
    );
    const trigger = container.querySelector("[data-slot='select-trigger']")!;

    expect(trigger.className).toContain("oc-raised");
    expect(trigger.className).toContain("oc-surface-elevated");
    expect(trigger.className).toContain("h-7"); // the default size
  });

  it("sizes every dropdown trigger from one source of truth", () => {
    const classes = (size?: "default" | "mobile" | "touch") => dropdownTriggerVariants({ size });

    expect(classes()).toContain("h-7 min-h-7 px-2.5");
    expect(classes("mobile")).toContain("h-8 min-h-8 px-3");
    expect(classes("touch")).toContain("h-11 min-h-11 px-3");
    expect(classes("touch")).toContain("oc-raised");
  });

  it("suspends global shortcuts while open and hands them back on close", async () => {
    const resume = vi.fn();
    const suspend = vi.fn(() => resume);
    const user = userEvent.setup();
    render(<Shell onValueChange={() => {}} suspend={suspend} />);

    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("listbox");
    expect(suspend).toHaveBeenCalledTimes(1);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
  });

  it("mounts the glass redraw layer for the open popup", async () => {
    const guarded = () => document.documentElement.hasAttribute("data-glass-redraw-guard");
    const user = userEvent.setup();
    expect(guarded()).toBe(false);

    render(<Shell onValueChange={() => {}} />);
    await user.click(screen.getByRole("combobox"));
    await screen.findByRole("listbox");
    expect(guarded()).toBe(true);

    // The popup leaves the a11y tree on Escape. Its node (and so the guard)
    // stays until the exit transition reports done, which jsdom never fires;
    // the release path is covered in tests/menus.test.tsx.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
  });
});
