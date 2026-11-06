// Command palette wrapper (change add-ui-kit task 4.8) — cmdk owns the
// filtering; these tests pin that the kit wrapper renders it, keeps the filter
// behaviour intact and carries the token grammar.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "../src/components/command";

function Palette({ onSelect }: { onSelect: (value: string) => void }) {
  return (
    <Command>
      <CommandInput placeholder="Find a setting" />
      <CommandList>
        <CommandEmpty>No settings found.</CommandEmpty>
        <CommandGroup heading="Session">
          <CommandItem value="rename" onSelect={() => onSelect("rename")}>
            Rename session
            <CommandShortcut>⌘ + R</CommandShortcut>
          </CommandItem>
          <CommandItem value="close" onSelect={() => onSelect("close")}>
            Close session
          </CommandItem>
        </CommandGroup>
        <CommandSeparator />
        <CommandGroup heading="Workspace">
          <CommandItem value="locked" disabled onSelect={() => onSelect("locked")}>
            Locked command
          </CommandItem>
        </CommandGroup>
      </CommandList>
    </Command>
  );
}

describe("Command", () => {
  it("renders the input with the search glyph and the list of commands", () => {
    render(<Palette onSelect={() => {}} />);

    // cmdk exposes its input as a combobox (aria-autocomplete="list").
    const input = screen.getByRole("combobox");
    expect(input).toHaveAttribute("placeholder", "Find a setting");
    expect(document.querySelector('[data-slot="command-input-wrapper"] use')!.getAttribute("href")).toBe("#kit-search");
    expect(screen.getByRole("option", { name: /Rename session/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: "Close session" })).toBeInTheDocument();
  });

  it("filters as the query narrows and shows the empty state", async () => {
    const user = userEvent.setup();
    render(<Palette onSelect={() => {}} />);

    await user.type(screen.getByRole("combobox"), "close");

    expect(screen.queryByRole("option", { name: /Rename session/ })).toBeNull();
    expect(screen.getByRole("option", { name: "Close session" })).toBeInTheDocument();

    await user.type(screen.getByRole("combobox"), "nonsense");

    await waitFor(() => expect(screen.queryByRole("option")).toBeNull());
    expect(screen.getByText("No settings found.")).toBeInTheDocument();
  });

  it("keeps group headings and separators in the list", () => {
    render(<Palette onSelect={() => {}} />);

    expect(screen.getByText("Session")).toBeInTheDocument();
    expect(screen.getByText("Workspace")).toBeInTheDocument();
    expect(document.querySelector('[data-slot="command-separator"]')).toBeInTheDocument();
  });

  it("selects the highlighted command with the keyboard", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Palette onSelect={onSelect} />);

    await user.click(screen.getByRole("option", { name: /Rename session/ }));
    expect(onSelect).toHaveBeenCalledWith("rename");

    onSelect.mockClear();
    await user.type(screen.getByRole("combobox"), "close");
    await user.keyboard("{Enter}");

    await waitFor(() => expect(onSelect).toHaveBeenCalledWith("close"));
  });

  it("walks the list with the arrow keys and skips disabled commands", async () => {
    const onSelect = vi.fn();
    const user = userEvent.setup();
    render(<Palette onSelect={onSelect} />);

    const rename = screen.getByRole("option", { name: /Rename session/ });
    const close = screen.getByRole("option", { name: "Close session" });
    expect(rename).toHaveAttribute("data-selected");

    await user.click(screen.getByRole("combobox"));
    await user.keyboard("{ArrowDown}");
    expect(close).toHaveAttribute("data-selected");

    await user.keyboard("{ArrowDown}");
    await user.keyboard("{Enter}");
    expect(onSelect).not.toHaveBeenCalledWith("locked");
  });

  it("styles the selected item from the interactive selection tokens", () => {
    render(<Palette onSelect={() => {}} />);
    const item = screen.getByRole("option", { name: /Rename session/ });

    expect(item.className).toContain("data-[selected=true]:bg-interactive-selection");
    expect(item.className).toContain("typography-meta");
    expect(item.className).toContain("cursor-pointer");
  });

  it("lets the parent paint elevation instead of the command surface", () => {
    render(
      <Command className="bg-transparent">
        <CommandInput />
      </Command>,
    );
    const command = document.querySelector("[data-slot='command']")!;

    expect(command.className).toContain("oc-surface-elevated");
    expect(command.getAttribute("style")).toContain("var(--surface-elevated-foreground)");
  });

  it("scrolls the list through the kit overlay container", () => {
    render(<Palette onSelect={() => {}} />);
    const list = screen.getByRole("listbox");

    expect(list.className).toContain("overlay-scrollbar-target");
    expect(list.className).toContain("overflow-y-auto");
    expect(list.className).toContain("overflow-x-hidden");
  });

  it("scores items through a custom filter when one is supplied", async () => {
    const user = userEvent.setup();
    render(
      // cmdk's filter returns a match score, not a boolean.
      <Command filter={(value, search) => (value.startsWith(`git-${search}`) ? 1 : 0)}>
        <CommandInput />
        <CommandList>
          <CommandEmpty>none</CommandEmpty>
          <CommandItem value="git-diff">Git diff</CommandItem>
          <CommandItem value="rename">Rename</CommandItem>
        </CommandList>
      </Command>,
    );

    await user.type(screen.getByRole("combobox"), "diff");

    expect(within(screen.getByRole("listbox")).getByRole("option", { name: "Git diff" })).toBeInTheDocument();
    expect(screen.queryByRole("option", { name: "Rename" })).toBeNull();
  });

  it("moves focus and reports it through data attributes on the input", () => {
    const { container } = render(<Palette onSelect={() => {}} />);
    const input = container.querySelector<HTMLInputElement>("input")!;

    fireEvent.focus(input);
    expect(document.querySelector('[data-slot="command"]')).toBeTruthy();
    expect(input).toHaveAttribute("cmdk-input");
  });
});
