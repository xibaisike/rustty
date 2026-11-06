// Ported from openchamber/packages/ui/src/components/ui/button.test.tsx
// (bun:test -> vitest) and extended for the spec scenarios "Variant and size
// props map to the design grammar" and "Derived interactive states".
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, test, vi } from "vitest";

import { Button } from "../src/components/button";

describe("Button", () => {
  test("defaults native buttons to type button", () => {
    const element = Button({ children: "Cancel" });

    expect(element.props.type).toBe("button");
  });

  test("preserves explicit native button types", () => {
    const element = Button({ children: "Save", type: "submit" });

    expect(element.props.type).toBe("submit");
  });

  test("does not default asChild buttons", () => {
    const element = Button({ asChild: true, children: "Link" });

    expect(element.props.type).toBe(undefined);
  });

  it("maps every documented variant onto the token grammar", () => {
    const cases: Array<[string, string]> = [
      ["default", "oc-raised-button"],
      ["destructive", "oc-raised-button"],
      ["info", "oc-raised-button"],
      ["neutral", "oc-raised"],
      ["outline", "oc-surface-elevated"],
      ["chip", "hover:bg-interactive-hover"],
      ["secondary", "bg-secondary"],
      ["ghost", "text-muted-foreground"],
      ["link", "hover:underline"],
    ];

    for (const [variant, marker] of cases) {
      const { container, unmount } = render(
        <Button variant={variant as never}>
          {variant}
        </Button>,
      );
      expect(container.querySelector("button")!.className, variant).toContain(marker);
      unmount();
    }
  });

  it("ramps the ghost text up the primary tone without a fill", () => {
    render(<Button variant="ghost">Quiet</Button>);

    const cls = screen.getByRole("button").className;
    expect(cls).toContain("hover:text-[color-mix(in_srgb,var(--primary-base)_94%,transparent)]");
    expect(cls).toContain("active:text-[var(--primary-base)]");
    expect(cls).not.toContain("bg-interactive");
  });

  it("holds the active look while aria-pressed", () => {
    render(
      <>
        <Button variant="default" aria-pressed>tint</Button>
        <Button variant="neutral" aria-pressed>neutral</Button>
        <Button variant="ghost" aria-pressed>ghost</Button>
      </>,
    );

    expect(screen.getByRole("button", { name: "tint", pressed: true }).className).toContain(
      "aria-pressed:bg-[color-mix(in_srgb,var(--primary-base)_22%,var(--background))]",
    );
    expect(screen.getByRole("button", { name: "neutral", pressed: true }).className).toContain(
      "aria-pressed:[background-image:linear-gradient(var(--interactive-active),var(--interactive-active))]",
    );
    expect(screen.getByRole("button", { name: "ghost", pressed: true }).className).toContain(
      "aria-pressed:text-[var(--primary-base)]",
    );
  });

  it("derives tinted hover and pressed fills from the base status tokens", () => {
    render(
      <Button variant="destructive">Delete</Button>,
    );

    const cls = screen.getByRole("button").className;
    expect(cls).toContain("bg-[color-mix(in_srgb,var(--status-error)_7%,var(--background))]");
    expect(cls).toContain("hover:bg-[color-mix(in_srgb,var(--status-error)_11%,var(--background))]");
    expect(cls).toContain("dark:hover:bg-[color-mix(in_srgb,var(--status-error)_14%,transparent)]");
  });

  it("maps the documented sizes", () => {
    for (const [size, marker] of [
      ["default", "h-8"],
      ["sm", "h-7"],
      ["xs", "h-6"],
      ["lg", "h-9"],
      ["icon", "size-8"],
    ] as const) {
      const { container, unmount } = render(<Button size={size}>{size}</Button>);
      expect(container.querySelector("button")!.className, size).toContain(marker);
      unmount();
    }
  });

  it("transitions color only, never layout", () => {
    render(<Button>Save</Button>);
    const cls = screen.getByRole("button").className;

    expect(cls).toContain("transition-[background-color,border-color,color,opacity]");
    expect(cls).toContain("duration-150");
    expect(cls).not.toMatch(/transition-\[[^\]]*(width|height|margin|padding|transform)/);
  });

  it("takes itself out of interaction when disabled", () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick}>
        Off
      </Button>,
    );

    const button = screen.getByRole("button");
    expect(button).toBeDisabled();
    expect(button.className).toContain("disabled:pointer-events-none");
    expect(button.className).toContain("disabled:opacity-50");

    fireEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("activates from the keyboard on Enter and Space", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Open</Button>);

    await user.tab();
    expect(screen.getByRole("button")).toHaveFocus();
    await user.keyboard("{Enter}");
    await user.keyboard(" ");
    await user.keyboard("{Enter}");

    expect(onClick).toHaveBeenCalled();
  });

  it("composes onto another element with asChild", () => {
    render(
      <Button asChild variant="outline">
        <a href="/sessions">Sessions</a>
      </Button>,
    );

    const link = screen.getByRole("link");
    expect(link.getAttribute("href")).toBe("/sessions");
    expect(link.className).toContain("oc-surface-elevated");
  });
});
