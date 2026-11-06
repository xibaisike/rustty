// Tabs (change add-ui-kit follow-on). The overflow half reuses the harness
// trick from scroll-shadow.test.tsx: jsdom reports no layout, so scroll metrics
// are defined per element and a scroll event drives the hook exactly as a real
// scroll would.
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Tab, Tabs, tabsTriggerVariants } from "../src/components/tabs";

type Metrics = Partial<{
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}>;

function setMetrics(el: HTMLElement, metrics: Metrics) {
  for (const [key, value] of Object.entries(metrics)) {
    Object.defineProperty(el, key, {
      value,
      configurable: true,
      writable: true,
    });
  }
}

function bar(
  props: Record<string, unknown> = {},
  values = ["one", "two", "three"],
) {
  const view = render(
    <Tabs data-testid="tabs" {...props}>
      {values.map((v) => (
        <Tab key={v} value={v}>
          {v}
        </Tab>
      ))}
    </Tabs>,
  );
  const list = view.getByRole("tablist");
  return { ...view, list };
}

describe("Tabs", () => {
  it("renders a horizontal tablist with the tabs as buttons", () => {
    const { list } = bar();
    expect(list).toHaveAttribute("role", "tablist");
    expect(list).toHaveAttribute("aria-label", "Tabs");
    expect(list.getAttribute("data-orientation")).toBe("horizontal");
    expect(screen.getAllByRole("tab")).toHaveLength(3);
    // A tab is a Button: type is explicit, nothing submits a surrounding form.
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab).toHaveAttribute("type", "button");
    }
  });

  it("selects on click, uncontrolled: aria-selected and the roving tab stop move", async () => {
    const user = userEvent.setup();
    const { getByText } = bar({ defaultValue: "one" });
    expect(getByText("one")).toHaveAttribute("aria-selected", "true");
    expect(getByText("one")).toHaveAttribute("tabindex", "0");
    expect(getByText("two")).toHaveAttribute("tabindex", "-1");

    await user.click(getByText("two"));
    expect(getByText("two")).toHaveAttribute("aria-selected", "true");
    expect(getByText("one")).toHaveAttribute("aria-selected", "false");
  });

  it("fires onValueChange and follows the controlled value", async () => {
    const onValueChange = vi.fn();
    const { getByText, rerender } = bar({ value: "one", onValueChange });
    await userEvent.click(getByText("three"));
    expect(onValueChange).toHaveBeenCalledWith("three");
    // Controlled: the click alone does not move the selection.
    expect(getByText("three")).toHaveAttribute("aria-selected", "false");
    rerender(
      <Tabs value="three" onValueChange={onValueChange}>
        <Tab value="one">one</Tab>
        <Tab value="two">two</Tab>
        <Tab value="three">three</Tab>
      </Tabs>,
    );
    expect(getByText("three")).toHaveAttribute("aria-selected", "true");
  });

  it("moves the cursor and selects with arrows, Home and End, wrapping past the ends", () => {
    bar({ defaultValue: "one" });
    const tabs = screen.getAllByRole("tab");
    tabs[0].focus();

    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(tabs[1], { key: "ArrowLeft" });
    fireEvent.keyDown(tabs[0], { key: "ArrowLeft" });
    expect(tabs[2]).toHaveFocus();

    fireEvent.keyDown(tabs[2], { key: "Home" });
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(tabs[0], { key: "End" });
    expect(tabs[2]).toHaveAttribute("aria-selected", "true");
  });

  it("skips disabled tabs in the keyboard ring and refuses their clicks", () => {
    const onValueChange = vi.fn();
    render(
      <Tabs defaultValue="one" onValueChange={onValueChange}>
        <Tab value="one">one</Tab>
        <Tab value="two" disabled>
          two
        </Tab>
        <Tab value="three">three</Tab>
      </Tabs>,
    );
    fireEvent.click(screen.getByText("two"));
    expect(onValueChange).not.toHaveBeenCalled();

    const tabs = screen.getAllByRole("tab");
    tabs[0].focus();
    fireEvent.keyDown(tabs[0], { key: "ArrowRight" });
    expect(tabs[2]).toHaveFocus();
    expect(onValueChange).toHaveBeenCalledWith("three");
    fireEvent.keyDown(tabs[2], { key: "ArrowLeft" });
    expect(tabs[0]).toHaveFocus();
  });

  it("marks overflow state on the scroller and reveals the edge overlays", () => {
    const { list } = bar({ defaultValue: "one" });
    setMetrics(list, { scrollWidth: 500, clientWidth: 200, scrollLeft: 0 });

    fireEvent.scroll(list, { target: { scrollLeft: 0 } });
    expect(list.dataset.rightScroll).toBe("true");
    expect(list.dataset.leftScroll).toBe("false");
    const edges = document.querySelectorAll('[data-slot="tabs-edge"]');
    expect(edges).toHaveLength(1);
    expect(edges[0]).toHaveAttribute("data-side", "end");
    // `both` mode: the end overlay carries a scroll button.
    expect(
      edges[0].querySelector('[data-slot="tabs-edge-button"]'),
    ).toBeTruthy();
    expect(screen.getByLabelText("Scroll tabs forward")).toBeInTheDocument();

    fireEvent.scroll(list, { target: { scrollLeft: 150 } });
    expect(list.dataset.leftRightScroll).toBe("true");
    expect(document.querySelectorAll('[data-slot="tabs-edge"]')).toHaveLength(
      2,
    );

    fireEvent.scroll(list, { target: { scrollLeft: 300 } });
    expect(document.querySelectorAll('[data-slot="tabs-edge"]')).toHaveLength(
      1,
    );
    expect(document.querySelector('[data-slot="tabs-edge"]')).toHaveAttribute(
      "data-side",
      "start",
    );
  });

  it("leaves no overlays when the tabs fit, and none at all in hidden mode", () => {
    const { list, unmount } = bar();
    setMetrics(list, { scrollWidth: 200, clientWidth: 200, scrollLeft: 0 });
    fireEvent.scroll(list);
    expect(document.querySelector('[data-slot="tabs-edge"]')).toBeNull();
    unmount();

    const { list: hidden } = bar({ overflow: "hidden" });
    setMetrics(hidden, { scrollWidth: 500, clientWidth: 200, scrollLeft: 0 });
    fireEvent.scroll(hidden);
    expect(hidden.dataset.rightScroll).toBeUndefined();
    expect(document.querySelectorAll('[data-slot="tabs-edge"]')).toHaveLength(
      0,
    );
  });

  it("fades without a button in fade mode, and buttons without a fade in buttons mode", () => {
    const { list } = bar({ overflow: "fade" });
    setMetrics(list, { scrollWidth: 500, clientWidth: 200, scrollLeft: 0 });
    fireEvent.scroll(list);
    const edge = document.querySelector('[data-slot="tabs-edge"]')!;
    expect(edge.getAttribute("class")).toContain("linear-gradient");
    expect(edge.querySelector('[data-slot="tabs-edge-button"]')).toBeNull();
  });

  it("shows a button but no gradient in buttons mode", () => {
    const { list } = bar({ overflow: "buttons" });
    setMetrics(list, { scrollWidth: 500, clientWidth: 200, scrollLeft: 0 });
    fireEvent.scroll(list);
    const edge = document.querySelector('[data-slot="tabs-edge"]')!;
    expect(edge.getAttribute("class")).not.toContain("linear-gradient");
    expect(edge.querySelector('[data-slot="tabs-edge-button"]')).toBeTruthy();
  });

  it("brings a selected tab into view", () => {
    const scrollIntoView = vi.fn();
    const previous = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      const { getByText } = bar({}, ["one", "two", "three"]);
      expect(scrollIntoView).not.toHaveBeenCalled(); // nothing selected on mount
      fireEvent.click(getByText("two"));
      expect(scrollIntoView).toHaveBeenCalledWith({
        inline: "nearest",
        block: "nearest",
      });
    } finally {
      Element.prototype.scrollIntoView = previous;
    }
  });

  it("styles the selected tab with the raised pill look, quiet otherwise", () => {
    const { getByText } = bar({ defaultValue: "one", variant: "button" });
    const selected = getByText("one");
    const plain = getByText("two");
    expect(selected.className).toContain("oc-raised");
    expect(selected.className).toContain("oc-surface-elevated");
    expect(plain.className).not.toContain("oc-raised");
    expect(plain.className).toContain("hover:bg-interactive-hover");
  });

  it("sets the chrome selected background and separates tabs with division bars", () => {
    const { getByText } = bar({
      defaultValue: "one",
      variant: "chrome",
      bgColor: "var(--interactive-active)",
    });
    expect(getByText("one").style.backgroundColor).toBe(
      "var(--interactive-active)",
    );
    expect(getByText("two").style.backgroundColor).toBe("");
    for (const value of ["one", "two", "three"]) {
      expect(getByText(value)).toHaveClass(
        "after:absolute",
        "after:bg-[var(--interactive-border)]",
      );
    }
    expect(getByText("three")).toHaveClass("last:after:hidden");
  });

  it("exposes the tab grammar for custom markup", () => {
    expect(tabsTriggerVariants({ selected: true })).toContain("oc-raised");
    expect(
      tabsTriggerVariants({ selected: true, variant: "shadcn" }),
    ).toContain("rounded-sm");
    expect(
      tabsTriggerVariants({ selected: true, variant: "chrome" }),
    ).toContain("rounded-t-lg");
    expect(tabsTriggerVariants({ selected: false })).toContain(
      "hover:bg-interactive-hover",
    );
    expect(tabsTriggerVariants({ size: "xs" })).toContain("h-6");
  });

  it("passes disabled through the prop, not just the attribute", () => {
    render(
      <Tabs defaultValue="a">
        <Tab value="a">a</Tab>
        <Tab value="b" disabled>
          b
        </Tab>
      </Tabs>,
    );
    expect(screen.getByText("b")).toBeDisabled();
    expect(screen.getByText("b")).toHaveAttribute("aria-disabled", "true");
  });

  it("renders asChild tabs as the consumer's element", () => {
    render(
      <Tabs defaultValue="docs">
        <Tab value="docs" asChild>
          <a href="#docs">docs</a>
        </Tab>
      </Tabs>,
    );
    const link = screen.getByRole("tab");
    expect(link.tagName).toBe("A");
    expect(link).toHaveAttribute("href", "#docs");
    expect(link).toHaveAttribute("aria-selected", "true");
  });
});
