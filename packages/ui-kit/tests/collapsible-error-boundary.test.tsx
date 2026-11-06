// Collapsible and ErrorBoundary (change add-ui-kit task 4.10).
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "../src/components/collapsible";
import { ErrorBoundary } from "../src/components/error-boundary";
import { UiKitProvider } from "../src/i18n";

function Boom(): React.ReactElement {
  throw new Error("panel exploded");
}

describe("Collapsible", () => {
  it("opens and closes its panel through the trigger", async () => {
    const user = userEvent.setup();
    render(
      <Collapsible defaultOpen>
        <CollapsibleTrigger>Registries</CollapsibleTrigger>
        <CollapsibleContent>
          <p>content inside</p>
        </CollapsibleContent>
      </Collapsible>,
    );

    const trigger = screen.getByRole("button", { name: "Registries" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("content inside")).toBeInTheDocument();

    await user.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "false"));

    await user.click(trigger);
    await waitFor(() => expect(trigger).toHaveAttribute("aria-expanded", "true"));
  });

  it("styles the trigger as quiet chrome and the panel as a color-only fade", () => {
    render(
      <Collapsible defaultOpen>
        <CollapsibleTrigger>Section</CollapsibleTrigger>
        <CollapsibleContent>x</CollapsibleContent>
      </Collapsible>,
    );

    const trigger = screen.getByRole("button", { name: "Section" });
    expect(trigger.className).toContain("hover:bg-interactive-hover");
    expect(trigger.className).toContain("text-start");

    const panel = document.querySelector("div[class*='transition-opacity']")!;
    expect(panel.className).toContain("motion-reduce:transition-none");
    expect(panel.className).toContain("duration-100");
    expect(panel.className).not.toMatch(/transition-\[[^\]]*(height|width|transform)/);
  });

  it("composes the trigger onto another element with asChild", async () => {
    const user = userEvent.setup();
    render(
      <Collapsible>
        <CollapsibleTrigger asChild>
          <a href="/x">Details</a>
        </CollapsibleTrigger>
        <CollapsibleContent>hidden</CollapsibleContent>
      </Collapsible>,
    );

    const link = screen.getByRole("link", { name: "Details" });
    expect(link).toHaveAttribute("aria-expanded", "false");

    await user.click(link);
    await waitFor(() => expect(link).toHaveAttribute("aria-expanded", "true"));
  });
});

describe("ErrorBoundary", () => {
  it("renders its children while nothing throws", () => {
    render(
      <ErrorBoundary>
        <p>healthy</p>
      </ErrorBoundary>,
    );

    expect(screen.getByText("healthy")).toBeInTheDocument();
  });

  it("catches a throw and shows the panel with the error details", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    const panel = await screen.findByText("Something went wrong");
    expect(panel).toBeInTheDocument();
    expect(screen.getByText(/panel exploded/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Try again" })).toBeInTheDocument();
    expect(screen.getByText("Error details")).toBeInTheDocument();
    spy.mockRestore();
  });

  it("restores the children from the try-again control", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const user = userEvent.setup();
    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    await screen.findByText("Something went wrong");
    await user.click(screen.getByRole("button", { name: "Try again" }));

    // The boundary resets; the same child throws again, so the panel returns.
    await waitFor(() => expect(screen.getByText("Something went wrong")).toBeInTheDocument());
    spy.mockRestore();
  });

  it("copies the error through the kit clipboard helper", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

    render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );
    await screen.findByText("Something went wrong");

    fireEvent.click(screen.getByRole("button", { name: "Copy" }));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(writeText.mock.calls[0]![0]).toContain("panel exploded");
    await waitFor(() => expect(screen.getByRole("button", { name: "Copied" })).toBeInTheDocument());
    spy.mockRestore();
  });

  it("prefers a caller's fallback over the panel", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <ErrorBoundary fallback={<p>quiet fallback</p>}>
        <Boom />
      </ErrorBoundary>,
    );

    expect(await screen.findByText("quiet fallback")).toBeInTheDocument();
    expect(screen.queryByText("Something went wrong")).toBeNull();
    spy.mockRestore();
  });

  it("takes every label from the provider", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    render(
      <UiKitProvider
        strings={{
          errorBoundary: {
            title: "Konrad is broken",
            tryAgain: "Retry please",
            copy: "Duplicate",
          },
        }}
      >
        <ErrorBoundary>
          <Boom />
        </ErrorBoundary>
      </UiKitProvider>,
    );

    const panel = await screen.findByText("Konrad is broken");
    const card = panel.closest("[data-slot='card']") as HTMLElement;
    expect(within(card).getByRole("button", { name: "Retry please" })).toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Duplicate" })).toBeInTheDocument();
    // Unlisted keys keep the English defaults.
    expect(screen.getByText(/unexpected error/)).toBeInTheDocument();
    spy.mockRestore();
  });

  it("keeps the panel on the raised card surface and the icon grammar", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(
      <ErrorBoundary>
        <Boom />
      </ErrorBoundary>,
    );

    await screen.findByText("Something went wrong");
    const card = container.querySelector("[data-slot='card']")!;
    expect(card.className).toContain("oc-surface-elevated");
    expect(container.querySelector("use")!.getAttribute("href")).toBe("#kit-error-warning");
    spy.mockRestore();
  });
});
