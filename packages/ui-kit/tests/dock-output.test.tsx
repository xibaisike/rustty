// DockOutput: the panel is controlled chrome — the caller's channels as tabs,
// the caller's content below, and actions that exist only when the caller
// answers them. Tail-following is the one thing it keeps, and it is reported
// on the root so a reader's scroll position is observable without layout.
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DockOutput,
  type DockOutputChannel,
} from "../src/surfaces/dock/dock-output";

const channels: DockOutputChannel[] = [
  { key: "ra", label: "rust-analyzer", description: "rust-analyzer output" },
  { key: "ts", label: "TypeScript" },
];

describe("DockOutput channels", () => {
  it("lists the channels as tabs and marks the active one", () => {
    render(<DockOutput channels={channels} activeKey="ra" content="line\n" />);

    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((tab) => tab.textContent)).toEqual([
      "rust-analyzer",
      "TypeScript",
    ]);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs[1].getAttribute("aria-selected")).toBe("false");
    expect(tabs[0].getAttribute("title")).toBe("rust-analyzer output");
    expect(tabs[1].getAttribute("title")).toBe("TypeScript");
  });

  it("reports a selection by key", async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <DockOutput
        channels={channels}
        activeKey="ra"
        content=""
        onSelect={onSelect}
      />,
    );

    await user.click(screen.getByRole("tab", { name: "TypeScript" }));
    expect(onSelect).toHaveBeenCalledWith("ts");
  });

  it("names the content region after the active channel", () => {
    render(<DockOutput channels={channels} activeKey="ts" content="x" />);
    expect(screen.getByRole("tabpanel").getAttribute("aria-label")).toBe(
      "TypeScript",
    );
  });
});

describe("DockOutput content", () => {
  it("shows the content exactly as the producer wrote it", () => {
    const { container } = render(
      <DockOutput
        channels={channels}
        activeKey="ra"
        content={"one\n  two\n"}
      />,
    );
    const content = container.querySelector("[data-output-content]");
    expect(content?.tagName).toBe("PRE");
    expect(content?.textContent).toBe("one\n  two\n");
    expect(content?.className).not.toContain("ttyd-output__content--wrap");
  });

  it("wraps only when the caller says so", () => {
    const { container } = render(
      <DockOutput channels={channels} activeKey="ra" content="x" wrap />,
    );
    expect(
      container.querySelector("[data-output-content]")?.className,
    ).toContain("ttyd-output__content--wrap");
  });

  it("explains an empty channel and an absent one", () => {
    const { container, rerender } = render(
      <DockOutput channels={channels} activeKey="ra" content="" />,
    );
    expect(container.querySelector("[data-output-empty]")?.textContent).toBe(
      "Nothing written yetThis channel has no output.",
    );

    rerender(<DockOutput channels={[]} activeKey={null} content="" />);
    expect(container.querySelector("[data-output-empty]")?.textContent).toBe(
      "No output channelsOutput an extension writes appears here.",
    );
    expect(screen.queryAllByRole("tab")).toHaveLength(0);
  });
});

describe("DockOutput actions", () => {
  it("offers no actions until the caller answers them", () => {
    const { container } = render(
      <DockOutput channels={channels} activeKey="ra" content="x" />,
    );
    expect(container.querySelectorAll("[data-output-action]")).toHaveLength(0);
  });

  it("clears the active channel, and only when it holds something", async () => {
    const user = userEvent.setup();
    const onClear = vi.fn();
    const { rerender } = render(
      <DockOutput
        channels={channels}
        activeKey="ra"
        content=""
        onClear={onClear}
      />,
    );
    const clear = screen.getByRole("button", { name: "Clear output" });
    expect((clear as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <DockOutput
        channels={channels}
        activeKey="ra"
        content="line\n"
        onClear={onClear}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Clear output" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("reports the wrap toggle with the state it was handed", async () => {
    const user = userEvent.setup();
    const onWrapChange = vi.fn();
    render(
      <DockOutput
        channels={channels}
        activeKey="ra"
        content="x"
        onWrapChange={onWrapChange}
      />,
    );
    const wrap = screen.getByRole("button", { name: "Wrap lines" });
    expect(wrap.getAttribute("aria-pressed")).toBe("false");

    await user.click(wrap);
    expect(onWrapChange).toHaveBeenCalledWith(true);
  });
});

describe("DockOutput tail following", () => {
  it("follows the end until the reader scrolls away from it", () => {
    const { container } = render(
      <DockOutput channels={channels} activeKey="ra" content="one\n" />,
    );
    const root = container.querySelector("[data-output]") as HTMLElement;
    const body = screen.getByRole("tabpanel");
    expect(root.getAttribute("data-output-follow")).toBe("true");

    // jsdom lays nothing out, so the geometry is stubbed: a body scrolled
    // well above its end is a reader who stopped following.
    Object.defineProperty(body, "scrollHeight", { value: 1000 });
    Object.defineProperty(body, "clientHeight", { value: 100 });
    Object.defineProperty(body, "scrollTop", { value: 100, writable: true });
    fireEvent.scroll(body);
    expect(root.getAttribute("data-output-follow")).toBe("false");

    Object.defineProperty(body, "scrollTop", { value: 900, writable: true });
    fireEvent.scroll(body);
    expect(root.getAttribute("data-output-follow")).toBe("true");
  });
});
