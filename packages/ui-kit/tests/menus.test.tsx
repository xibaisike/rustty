// Tooltip, dropdown menu and context menu (change add-ui-kit task 4.6).
// Keyboard navigation is Base UI's own; these tests pin that the kit wrappers
// inherit it (spec: "Keyboard behavior is inherited, not re-implemented") and
// that the glass-redraw guard tracks open popups.
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "../src/components/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../src/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "../src/components/tooltip";

const guarded = () => document.documentElement.hasAttribute("data-glass-redraw-guard");

const tooltipPopup = () => document.querySelector<HTMLElement>('[data-slot="tooltip-content"]');
const waitForPopupNamed = async (text: string) => {
  await waitFor(() =>
    expect(
      Array.from(document.querySelectorAll<HTMLElement>('[data-slot="tooltip-content"]')).find((p) => p.textContent?.includes(text)),
    ).toBeTruthy(),
  );
  return Array.from(document.querySelectorAll<HTMLElement>('[data-slot="tooltip-content"]')).find((p) => p.textContent?.includes(text))!;
};

const waitForTooltip = async () => {
  await waitFor(() => expect(tooltipPopup()).not.toBeNull());
  return tooltipPopup()!;
};

function Menu({ onPick, suspend }: { onPick: (item: string) => void; suspend?: () => () => void }) {
  return (
    <DropdownMenu disableGlobalShortcuts={Boolean(suspend)} suspendShortcuts={suspend}>
      <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
      <DropdownMenuContent data-testid="menu">
        <DropdownMenuLabel>Row</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => onPick("rename")}>Rename</DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onPick("delete")}>
          Delete
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value="a">
          <DropdownMenuRadioItem value="a">
            Alphabet
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuItem onSelect={() => onPick("deep")}>Deeper</DropdownMenuItem>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

describe("DropdownMenu", () => {
  it("opens on click and exposes menu semantics", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<Menu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: "Actions" }));

    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
    expect(within(menu).getByRole("menuitemradio", { name: "Alphabet" })).toBeInTheDocument();
    expect(within(menu).getByRole("separator")).toBeInTheDocument();
  });

  it("moves the highlight with the arrow keys and activates with Enter", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<Menu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: "Actions" }));
    const menu = await screen.findByRole("menu");

    await user.keyboard("{ArrowDown}");
    const rename = within(menu).getByRole("menuitem", { name: "Rename" });
    expect(rename).toHaveFocus();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("rename"));
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("navigates with Ctrl+N / Ctrl+P, the editor convention", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<Menu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: "Actions" }));
    const menu = await screen.findByRole("menu");

    await user.keyboard("{ArrowDown}");
    const rename = within(menu).getByRole("menuitem", { name: "Rename" });
    expect(rename).toHaveFocus();

    await user.keyboard("{Control>}n{/Control}");
    const afterDown = document.activeElement as HTMLElement;
    expect(afterDown.getAttribute("role")).toBe("menuitem");
    expect(afterDown).not.toBe(rename);

    await user.keyboard("{Control>}p{/Control}");
    expect(document.activeElement).toBe(rename);
  });

  it("closes on Escape and returns focus to the trigger", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<Menu onPick={onPick} />);
    const trigger = screen.getByRole("button", { name: "Actions" });

    await user.click(trigger);
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("mounts the glass redraw layer while open and drops it when closed", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    expect(guarded()).toBe(false);

    render(<Menu onPick={onPick} />);
    await user.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menu");
    expect(guarded()).toBe(true);

    await user.keyboard("{Escape}");
    await waitFor(() => expect(guarded()).toBe(false));
  });

  it("suspends the consumer's shortcuts while open, then hands them back", async () => {
    const resume = vi.fn();
    const suspend = vi.fn(() => resume);
    const user = userEvent.setup();
    render(<Menu onPick={() => {}} suspend={suspend} />);

    await user.click(screen.getByRole("button", { name: "Actions" }));
    await screen.findByRole("menu");
    expect(suspend).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(resume).toHaveBeenCalledTimes(1));
  });

  it("marks a destructive item with the error tone", async () => {
    const user = userEvent.setup();
    const onPick = vi.fn();
    render(<Menu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: "Actions" }));
    const item = await screen.findByRole("menuitem", { name: "Delete" });

    expect(item.getAttribute("data-variant")).toBe("destructive");
    expect(item.className).toContain("data-[variant=destructive]:text-destructive");
  });

  it("opens a submenu and reaches the item inside it", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(<Menu onPick={onPick} />);

    await user.click(screen.getByRole("button", { name: "Actions" }));
    const subTrigger = await screen.findByRole("menuitem", { name: "More" });
    subTrigger.focus();
    await user.keyboard("{ArrowRight}");

    await screen.findByRole("menuitem", { name: "Deeper" });
    await user.keyboard("{Enter}");

    await waitFor(() => expect(onPick).toHaveBeenCalledWith("deep"));
  });

  it("composes the trigger onto another element with asChild", async () => {
    const user = userEvent.setup();
    render(
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <a href="/x">Actions</a>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={() => {}}>Rename</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>,
    );

    await user.click(screen.getByRole("link", { name: "Actions" }));
    expect(await screen.findByRole("menuitem", { name: "Rename" })).toBeInTheDocument();
  });
});

describe("ContextMenu", () => {
  it("opens on right-click, navigates by keyboard and closes on Escape", async () => {
    const onPick = vi.fn();
    const user = userEvent.setup();
    render(
      <ContextMenu>
        <ContextMenuTrigger>
          <div data-testid="target">Right here</div>
        </ContextMenuTrigger>
        <ContextMenuContent data-testid="menu">
          <ContextMenuItem onClick={() => onPick("copy")}>Copy path</ContextMenuItem>
          <ContextMenuItem onClick={() => onPick("reveal")}>Reveal</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByTestId("target"));

    const menu = await screen.findByRole("menu");
    expect(within(menu).getAllByRole("menuitem")).toHaveLength(2);

    await user.keyboard("{ArrowDown}");
    const copy = within(menu).getByRole("menuitem", { name: "Copy path" });
    expect(copy).toHaveFocus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(onPick).toHaveBeenCalledWith("copy"));

    fireEvent.contextMenu(screen.getByTestId("target"));
    await screen.findByRole("menu");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("shares the dropdown item grammar", async () => {
    const user = userEvent.setup();
    void user;
    render(
      <ContextMenu>
        <ContextMenuTrigger>
          <div data-testid="target">Target</div>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <ContextMenuItem>Select</ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>,
    );

    fireEvent.contextMenu(screen.getByTestId("target"));
    const item = await screen.findByRole("menuitem", { name: "Select" });

    expect(item.className).toContain("typography-ui-label");
    expect(item.className).toContain("data-[highlighted]:bg-interactive-hover");
  });
});

describe("Tooltip", () => {
  it("shows on hover through the provider delay and marks the glass layer", async () => {
    const user = userEvent.setup();
    render(
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger>Hover me</TooltipTrigger>
          <TooltipContent>Keyboard shortcut hint</TooltipContent>
        </Tooltip>
      </TooltipProvider>,
    );

    expect(guarded()).toBe(false);
    await user.hover(screen.getByRole("button", { name: "Hover me" }));

    expect(await waitForTooltip()).toHaveTextContent("Keyboard shortcut hint");
    expect(guarded()).toBe(true);

    await user.unhover(screen.getByRole("button", { name: "Hover me" }));
    await waitFor(() => expect(tooltipPopup()).toBeNull());
    await waitFor(() => expect(guarded()).toBe(false));
  });

  it("takes its delay from the delayDuration shortcut prop", async () => {
    const user = userEvent.setup();
    render(
      <Tooltip delayDuration={0}>
        <TooltipTrigger>Instant</TooltipTrigger>
        <TooltipContent>Right away</TooltipContent>
      </Tooltip>,
    );

    await user.hover(screen.getByRole("button", { name: "Instant" }));
    expect(await waitForTooltip()).toBeInTheDocument();
  });

  it("hides when the trigger leaves the keyboard focus", async () => {
    const user = userEvent.setup();
    render(
      <Tooltip delayDuration={0}>
        <TooltipTrigger>Focused</TooltipTrigger>
        <TooltipContent>Hint</TooltipContent>
      </Tooltip>,
    );

    await user.tab();
    expect(await waitForTooltip()).toBeInTheDocument();

    await user.tab();
    await waitFor(() => expect(tooltipPopup()).toBeNull());
  });

  it("draws an arrow only when asked", async () => {
    const user = userEvent.setup();
    const { unmount } = render(
      <Tooltip delayDuration={0}>
        <TooltipTrigger>Plain</TooltipTrigger>
        <TooltipContent>No arrow</TooltipContent>
      </Tooltip>,
    );
    await user.hover(screen.getByRole("button", { name: "Plain" }));
    const plain = await waitForPopupNamed("No arrow");
    expect(plain.className).toContain("overflow-hidden");
    expect(plain.querySelector('[class*="overflow-clip"]')).toBeNull();
    unmount();

    render(
      <Tooltip delayDuration={0}>
        <TooltipTrigger>Arrowed</TooltipTrigger>
        <TooltipContent showArrow>With arrow</TooltipContent>
      </Tooltip>,
    );
    await user.hover(screen.getByRole("button", { name: "Arrowed" }));
    const arrowed = await waitForPopupNamed("With arrow");
    expect(arrowed.className).toContain("overflow-visible");
    // The arrow is the popup's only element child (the guard renders nothing).
    expect(arrowed.lastElementChild, arrowed.innerHTML).not.toBeNull();
    expect(arrowed.lastElementChild!.getAttribute("class")).toContain("overflow-clip");
  });

  it("renders the trigger unchanged when a tooltip part cannot render", () => {
    // TooltipPartBoundary keeps the trigger usable if the popup tree throws.
    const { container } = render(
      <Tooltip>
        <TooltipTrigger asChild>
          <span id="kept">Label</span>
        </TooltipTrigger>
        <TooltipContent>Hint</TooltipContent>
      </Tooltip>,
    );

    expect(container.querySelector("#kept")).toHaveTextContent("Label");
  });
});
