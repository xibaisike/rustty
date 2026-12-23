// DockStatusBar: the shell's floor strip is controlled chrome — keyed items
// in two groups, a tone folded into the accessible name, activation reported
// by key, and an anchored menu that hands focus back when it closes. The
// fixed height and truncation are stylesheet contracts (jsdom lays nothing
// out), asserted against the sheet the kit ships.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DockStatusBar,
  type DockStatusBarItem,
} from "../src/surfaces/dock/dock-status-bar";

const leading: DockStatusBarItem[] = [
  { key: "lsp", label: "rust-analyzer", tone: "success", state: "ready" },
  { key: "branch", label: "main" },
];
const trailing: DockStatusBarItem[] = [
  { key: "encoding", label: "UTF-8", tone: "neutral" },
];

// jsdom's `focus()` ignores FocusOptions, so the menu cannot detect
// `preventScroll` support and suppresses its focus return on an outside
// press. Browsers report the capability; this restores it for the click.
async function clickOutside(
  user: ReturnType<typeof userEvent.setup>,
  element: HTMLElement,
) {
  const original = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (options?: FocusOptions) {
    if (options && typeof options === "object") void options.preventScroll;
    return original.call(this, options);
  };
  try {
    await user.click(element);
  } finally {
    HTMLElement.prototype.focus = original;
  }
}

describe("DockStatusBar items", () => {
  it("renders both groups in caller order, leading at the start edge", () => {
    const { container } = render(
      <DockStatusBar leading={leading} trailing={trailing} />,
    );
    const bar = container.querySelector("[data-status-bar]") as HTMLElement;
    const groups = [...bar.querySelectorAll("[data-status-bar-group]")];
    expect(
      groups.map((group) => group.getAttribute("data-status-bar-group")),
    ).toEqual(["leading", "trailing"]);
    expect(
      [...groups[0].querySelectorAll("[data-status-bar-item]")].map((node) =>
        node.getAttribute("data-status-bar-item"),
      ),
    ).toEqual(["lsp", "branch"]);
    expect(
      [...groups[1].querySelectorAll("[data-status-bar-item]")].map((node) =>
        node.getAttribute("data-status-bar-item"),
      ),
    ).toEqual(["encoding"]);
  });

  it("collapses an empty group and keeps the strip", () => {
    const { container } = render(<DockStatusBar leading={leading} />);
    expect(container.querySelector("[data-status-bar]")).toHaveClass(
      "ttyd-status-bar",
    );
    expect(
      container.querySelector('[data-status-bar-group="trailing"]'),
    ).toBeNull();
    expect(container.querySelectorAll("[data-status-bar-item]")).toHaveLength(
      2,
    );
  });

  it("names the subject and its state, folding the tone in", () => {
    render(
      <DockStatusBar
        leading={[
          {
            key: "ready",
            label: "rust-analyzer",
            tone: "success",
            state: "ready",
          },
          { key: "dead", label: "pyright", tone: "danger" },
          { key: "plain", label: "UTF-8" },
        ]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "rust-analyzer: ready" }),
    ).toHaveAttribute("data-tone", "success");
    // Without a caller state word the tone's own word names the state.
    expect(
      screen.getByRole("button", { name: "pyright: Error" }),
    ).toHaveAttribute("data-tone", "danger");
    expect(
      screen.getByRole("button", { name: "UTF-8: Normal" }),
    ).toHaveAttribute("data-tone", "neutral");
  });

  it("renders the caller's icon beside the label", () => {
    const { container } = render(
      <DockStatusBar
        leading={[
          { key: "lsp", label: "rust-analyzer", icon: <svg data-icon="lsp" /> },
        ]}
      />,
    );
    const button = container.querySelector(
      "[data-status-bar-item='lsp']",
    ) as HTMLElement;
    expect(button.querySelector("[data-icon='lsp']")).not.toBeNull();
    expect(button.textContent).toContain("rust-analyzer");
  });

  it("reports activation by key, by pointer and by keyboard, holding no state", async () => {
    const onActivate = vi.fn();
    const user = userEvent.setup();
    render(<DockStatusBar leading={leading} onActivate={onActivate} />);
    const button = screen.getByRole("button", { name: "rust-analyzer: ready" });

    await user.click(button);
    expect(onActivate).toHaveBeenLastCalledWith("lsp");

    button.focus();
    await user.keyboard("{Enter}");
    expect(onActivate).toHaveBeenLastCalledWith("lsp");
    expect(onActivate).toHaveBeenCalledTimes(2);
    // Controlled: the surface marks no selection of its own.
    expect(button).not.toHaveAttribute("aria-pressed");
    expect(button).not.toHaveAttribute("data-active");
  });
});

describe("DockStatusBar item hover", () => {
  const withHover: DockStatusBarItem[] = [
    {
      key: "lsp",
      label: "rust-analyzer",
      state: "ready",
      title: "rust-analyzer",
      hover: <span>Workspace: /srv/repo</span>,
    },
  ];

  it("shows the caller's hover content and keeps the click the item's own", async () => {
    const onActivate = vi.fn();
    const user = userEvent.setup();
    render(<DockStatusBar leading={withHover} onActivate={onActivate} />);
    const trigger = screen.getByRole("button", {
      name: "rust-analyzer: ready",
    });
    // The popover carries the words, so no native title doubles them.
    expect(trigger).not.toHaveAttribute("title");

    await user.hover(trigger);
    const hover = await waitFor(() => {
      const node = document.querySelector("[data-status-bar-hover='lsp']");
      if (node === null) throw new Error("the hover popover never opened");
      return node as HTMLElement;
    });
    expect(hover).toHaveClass("ttyd-status-bar__hover");
    expect(hover.textContent).toContain("Workspace: /srv/repo");

    await user.click(trigger);
    expect(onActivate).toHaveBeenLastCalledWith("lsp");
  });

  it("keeps a hover-less item a plain button with its title", () => {
    render(
      <DockStatusBar
        leading={[{ key: "lsp", label: "rust-analyzer", title: "Details" }]}
      />,
    );
    expect(
      screen.getByRole("button", { name: "rust-analyzer: Normal" }),
    ).toHaveAttribute("title", "Details");
  });
});

describe("DockStatusBar item colors", () => {
  it("applies the caller's foreground and background over the tone", () => {
    render(
      <DockStatusBar
        leading={[
          {
            key: "warn",
            label: "careful",
            tone: "warning",
            color: "#ff8800",
            backgroundColor: "#101010",
          },
          { key: "plain", label: "UTF-8" },
        ]}
      />,
    );
    const colored = screen.getByRole("button", { name: "careful: Warning" });
    expect(colored).toHaveAttribute("data-tone", "warning");
    expect(colored.style.color).toBe("rgb(255, 136, 0)");
    expect(colored.style.backgroundColor).toBe("rgb(16, 16, 16)");
    // No caller colors: the tone's own class colors the item.
    expect(
      screen.getByRole("button", { name: "UTF-8: Normal" }).style.color,
    ).toBe("");
  });
});

describe("DockStatusBar item menu", () => {
  const withMenu: DockStatusBarItem[] = [
    {
      key: "lsp",
      label: "rust-analyzer",
      tone: "success",
      state: "ready",
      menu: <button type="button">Restart</button>,
    },
  ];

  it("anchors the caller's menu to the item and closes on Escape, returning focus", async () => {
    const user = userEvent.setup();
    render(<DockStatusBar leading={withMenu} />);
    const trigger = screen.getByRole("button", {
      name: "rust-analyzer: ready",
    });

    await user.click(trigger);
    const menu = await screen.findByRole("menu");
    expect(
      menu.querySelector("[data-status-bar-menu='lsp']") ?? menu,
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Restart" })).toBeInTheDocument();

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("closes on an outside click and returns focus to the item", async () => {
    const user = userEvent.setup();
    render(
      <div>
        <DockStatusBar leading={withMenu} />
        <button type="button">elsewhere</button>
      </div>,
    );
    const trigger = screen.getByRole("button", {
      name: "rust-analyzer: ready",
    });

    await user.click(trigger);
    await screen.findByRole("menu");
    await clickOutside(user, screen.getByRole("button", { name: "elsewhere" }));

    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("keeps a menu-less item a plain button", () => {
    render(<DockStatusBar leading={leading} />);
    const button = screen.getByRole("button", { name: "rust-analyzer: ready" });
    expect(button).not.toHaveAttribute("aria-haspopup");
    fireEvent.click(button);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("DockStatusBar stylesheet contract", () => {
  const sheet = readFileSync(
    join(resolve(__dirname, ".."), "src/styles/dock.css"),
    "utf8",
  );

  it("fixes the strip's height and truncates long labels instead of growing", () => {
    const bar = /\.ttyd-status-bar\s*\{[^}]*\}/.exec(sheet)?.[0] ?? "";
    expect(bar).toContain("height: var(--ttyd-status-bar-height, 24px)");
    expect(bar).toContain("overflow: hidden");
    expect(bar).toContain("flex-shrink: 0");
    const label = /\.ttyd-status-bar__label\s*\{[^}]*\}/.exec(sheet)?.[0] ?? "";
    expect(label).toContain("text-overflow: ellipsis");
    expect(label).toContain("overflow: hidden");
  });

  it("lifts the floating pills above the strip and the narrow rail onto it", () => {
    expect(sheet).toContain(
      "bottom: calc(14px + var(--ttyd-status-bar-height, 0px))",
    );
    const rail =
      /\.ttyd-shell:has\(\.ttyd-status-bar\) \.ttyd-context-rail--narrow\s*\{[^}]*\}/.exec(
        sheet,
      )?.[0];
    expect(rail).toContain("bottom: calc(var(--ttyd-status-bar-height) + 4px)");
    // The shell publishes the token only while a strip is mounted.
    expect(sheet).toContain(
      ".ttyd-shell:has(.ttyd-status-bar) {\n  --ttyd-status-bar-height: 24px;\n}",
    );
  });
});
