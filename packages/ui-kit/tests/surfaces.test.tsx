// Surface exemplars (change add-ui-kit tasks 5.1-5.3) — the DOM contracts the
// spec names: hover reveals actions over the row without moving geometry, panel
// chrome keeps its header fixed while the body scrolls, and an empty state
// renders its parts.
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { Button } from "../src/components/button";
import { UiKitProvider } from "../src/i18n";
import { EmptyState } from "../src/surfaces/empty-state";
import { HoverActionRow } from "../src/surfaces/hover-action-row";
import { PanelChrome, Toolbar } from "../src/surfaces/panel-chrome";

function Actions({ count }: { count: number }) {
  // An inline list, so the row can derive how far the actions reach in.
  return Array.from({ length: count }, (_, index) => (
    <Button
      key={index}
      size="xs"
      variant="ghost"
      aria-label={`action ${index + 1}`}
    >
      x
    </Button>
  ));
}

describe("HoverActionRow", () => {
  it("reveals actions over the row's end and masks the label they cover", () => {
    const { container } = render(
      <HoverActionRow
        data-testid="row"
        actions={<Actions count={2} />}
        actionCount={2}
        meta="12m"
      >
        My session
      </HoverActionRow>,
    );

    const label = container.querySelector(
      "[data-slot='hover-action-row-label']",
    )!;
    const actions = container.querySelector(
      "[data-slot='hover-action-row-actions']",
    )!;
    const meta = container.querySelector(
      "[data-slot='hover-action-row-meta']",
    )!;

    // The mask utility is applied through the row's own hover group.
    expect(label.className).toContain("group-hover/hover-row:oc-actions-mask");
    expect(label.className).toContain(
      "group-has-[:focus-visible]/hover-row:oc-actions-mask",
    );
    expect(label.className).toContain("truncate");

    // Over the end, never in flow: this is what keeps the row's geometry fixed.
    expect(actions.className).toContain("absolute");
    expect(actions.className).toContain("inset-e-1");
    expect(actions.className).toContain("opacity-0");
    expect(actions.className).toContain("group-hover/hover-row:opacity-100");

    // The covered meta fades rather than moving.
    expect(meta.className).toContain("group-hover/hover-row:opacity-0");
    expect(meta.className).not.toContain("hidden");

    expect(
      container
        .querySelector("[data-slot='hover-action-row']")!
        .getAttribute("style"),
    ).toContain("--oc-actions-reserve: 28px");
  });

  it("keeps every class identical while the row is hovered — zero layout shift", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <HoverActionRow actions={<Actions count={1} />} meta="now">
        Session one
      </HoverActionRow>,
    );
    const row = container.querySelector("[data-slot='hover-action-row']")!;
    const label = container.querySelector(
      "[data-slot='hover-action-row-label']",
    )!;
    const actions = container.querySelector(
      "[data-slot='hover-action-row-actions']",
    )!;
    const before = [row.className, label.className, actions.className];

    await user.hover(row);

    expect([row.className, label.className, actions.className]).toEqual(before);
    expect(row.querySelectorAll("[data-slot]")).toHaveLength(4);
  });

  it("shows the actions without hover when asked, and masks then too", () => {
    const { container } = render(
      <HoverActionRow
        actions={<Actions count={3} />}
        actionCount={3}
        alwaysShowActions
      >
        Open row
      </HoverActionRow>,
    );

    expect(
      container.querySelector("[data-slot='hover-action-row-actions']")!
        .className,
    ).toContain("opacity-100");
    expect(
      container.querySelector("[data-slot='hover-action-row-label']")!
        .className,
    ).toContain("oc-actions-mask");
    expect(
      container
        .querySelector("[data-slot='hover-action-row']")!
        .getAttribute("style"),
    ).toContain("--oc-actions-reserve: 46px");
  });

  it("derives the reach-in from an inline list of actions", () => {
    const { container } = render(
      <HoverActionRow
        actions={[
          <Button key="a" size="xs" variant="ghost" aria-label="a" />,
          <Button key="b" size="xs" variant="ghost" aria-label="b" />,
          <Button key="c" size="xs" variant="ghost" aria-label="c" />,
        ]}
      >
        Three actions
      </HoverActionRow>,
    );

    expect(
      container
        .querySelector("[data-slot='hover-action-row']")!
        .getAttribute("style"),
    ).toContain("--oc-actions-reserve: 46px");
  });

  it("stays a plain row when it has no actions", () => {
    const { container } = render(
      <HoverActionRow meta="5m">No actions here</HoverActionRow>,
    );

    expect(
      container.querySelector("[data-slot='hover-action-row-actions']"),
    ).toBeNull();
    expect(
      container.querySelector("[data-slot='hover-action-row-label']")!
        .className,
    ).not.toContain("oc-actions-mask");
  });

  it("is a row of any element type and reports selection", () => {
    const onClick = vi.fn();
    render(
      <HoverActionRow as="button" selected onClick={onClick}>
        Chosen
      </HoverActionRow>,
    );

    const row = screen.getByRole("button", { name: "Chosen" });
    expect(row).toHaveAttribute("data-selected", "true");
    fireEvent.click(row);
    expect(onClick).toHaveBeenCalled();
  });
});

describe("PanelChrome", () => {
  it("keeps the header fixed and lets the body scroll inside the panel", () => {
    const { container } = render(
      <PanelChrome
        title="Registries"
        actions={<Button size="xs">Add</Button>}
        data-testid="panel"
      >
        <p>content</p>
      </PanelChrome>,
    );

    const panel = container.querySelector("[data-slot='panel-chrome']")!;
    const header = container.querySelector(
      "[data-slot='panel-chrome-header']",
    )!;
    const body = container.querySelector("[data-slot='panel-chrome-body']")!;
    const scroller = body.querySelector(".overlay-scrollbar-target")!;

    // The header is a fixed row of the column; the body takes what is left.
    expect(header.className).toContain("shrink-0");
    expect(header.parentElement).toBe(panel);
    expect(body.parentElement).toBe(panel);
    expect(body.className).toContain("min-h-0");
    expect(body.className).toContain("flex-1");

    // The scroller is the body's own region, never the document.
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller).toContainElement(container.querySelector("p")!);
    expect(
      within(header as HTMLElement).getByText("Registries"),
    ).toBeInTheDocument();
    expect(
      within(header as HTMLElement).getByRole("button", { name: "Add" }),
    ).toBeInTheDocument();
  });

  it("gives the panel a name from its header title", () => {
    const { container } = render(
      <PanelChrome title="Sessions">
        <p>rows</p>
      </PanelChrome>,
    );

    const heading = container.querySelector(
      "[data-slot='panel-chrome-title']",
    )!;
    expect(heading.tagName).toBe("H2");
    expect(heading).toHaveTextContent("Sessions");
    expect(heading.className).toContain("truncate");
  });

  it("opts into scroll-edge fades for its body", () => {
    const { container } = render(
      <PanelChrome title="Snapshots" scrollShadow>
        <p>many</p>
      </PanelChrome>,
    );
    const scroller = container.querySelector(
      ".overlay-scrollbar-target",
    ) as HTMLElement;

    expect(scroller).toHaveAttribute("data-scroll-shadow");
  });

  it("holds a control strip at its own height", () => {
    const { container } = render(
      <Toolbar aria-label="Filter">
        <Button size="xs">All</Button>
        <Button size="xs">Open</Button>
      </Toolbar>,
    );

    const bar = screen.getByRole("toolbar", { name: "Filter" });
    expect(bar.className).toContain("h-9");
    expect(bar.className).toContain("shrink-0");
    expect(bar.getAttribute("aria-orientation")).toBe("horizontal");
    expect(within(bar).getAllByRole("button")).toHaveLength(2);
    expect(container.querySelector("[data-slot='toolbar']")).toBe(bar);
  });

  it("leaves the toolbar role off when it is only a layout row", () => {
    render(
      <Toolbar asToolbarRole={false} aria-label="Layout">
        <span>x</span>
      </Toolbar>,
    );

    expect(screen.queryByRole("toolbar")).toBeNull();
  });
});

describe("EmptyState", () => {
  it("renders icon, title, description and action", () => {
    const { container } = render(
      <EmptyState
        icon="search"
        title="No sessions"
        description="Open a terminal to start one."
        action={<Button variant="outline">New session</Button>}
      />,
    );

    expect(container.querySelector("use")!.getAttribute("href")).toBe(
      "#kit-search",
    );
    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("No sessions")).toBeInTheDocument();
    expect(
      screen.getByText("Open a terminal to start one."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "New session" }),
    ).toBeInTheDocument();
  });

  it("renders just the sentence when there is nothing else to offer", () => {
    const { container } = render(<EmptyState title="Nothing here" />);

    expect(
      container.querySelector("[data-slot='empty-state-icon']"),
    ).toBeNull();
    expect(
      container.querySelector("[data-slot='empty-state-description']"),
    ).toBeNull();
    expect(
      container.querySelector("[data-slot='empty-state-action']"),
    ).toBeNull();
    expect(screen.getByText("Nothing here")).toBeInTheDocument();
  });

  it("puts extra content after the action", () => {
    render(
      <EmptyState title="No logs" action={<Button>Retry</Button>}>
        <p className="typography-meta">Retries in 5s</p>
      </EmptyState>,
    );

    expect(screen.getByText("Retries in 5s")).toBeInTheDocument();
  });

  it("renders the idle-mode defaults before any query", () => {
    const { container } = render(<EmptyState state="idle" />);

    expect(
      container.querySelector("[data-slot='empty-state']"),
    ).toHaveAttribute("data-state", "idle");
    expect(container.querySelector("use")!.getAttribute("href")).toBe(
      "#kit-search",
    );
    expect(screen.getByText("Type a query to search")).toBeInTheDocument();
    expect(
      screen.getByText("Results appear here once you search."),
    ).toBeInTheDocument();
  });

  it("renders the empty-mode defaults after no results", () => {
    const { container } = render(<EmptyState state="empty" />);

    expect(
      container.querySelector("[data-slot='empty-state']"),
    ).toHaveAttribute("data-state", "empty");
    expect(container.querySelector("use")!.getAttribute("href")).toBe(
      "#kit-file-list-3",
    );
    expect(screen.getByText("No results")).toBeInTheDocument();
    expect(
      screen.getByText("Nothing matches your search."),
    ).toBeInTheDocument();
  });

  it("lets caller props override a mode's defaults field by field", () => {
    const { container } = render(
      <EmptyState
        state="empty"
        icon="restart"
        title="Custom title"
        description="Custom description"
      />,
    );

    expect(container.querySelector("use")!.getAttribute("href")).toBe(
      "#kit-restart",
    );
    expect(screen.getByText("Custom title")).toBeInTheDocument();
    expect(screen.getByText("Custom description")).toBeInTheDocument();
    expect(screen.queryByText("No results")).toBeNull();
  });

  it("omits mode defaults when no state is given", () => {
    render(<EmptyState title="Nothing here" />);

    expect(screen.queryByText("Type a query to search")).toBeNull();
    expect(screen.queryByText("No results")).toBeNull();
  });

  it("localizes both modes through the provider", () => {
    render(
      <UiKitProvider
        strings={{
          emptyState: { idleTitle: "Buscar", emptyTitle: "Sin resultados" },
        }}
      >
        <EmptyState state="idle" />
        <EmptyState state="empty" />
      </UiKitProvider>,
    );

    expect(screen.getByText("Buscar")).toBeInTheDocument();
    expect(screen.getByText("Sin resultados")).toBeInTheDocument();
    // Untouched keys in the group keep their English default.
    expect(
      screen.getByText("Results appear here once you search."),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Nothing matches your search."),
    ).toBeInTheDocument();
  });

  it("announces a mode change while mounted", () => {
    const { rerender } = render(<EmptyState state="idle" />);
    const status = screen.getByRole("status");
    expect(
      within(status).getByText("Type a query to search"),
    ).toBeInTheDocument();

    rerender(<EmptyState state="empty" />);
    expect(within(status).getByText("No results")).toBeInTheDocument();
    expect(within(status).queryByText("Type a query to search")).toBeNull();
  });
});
