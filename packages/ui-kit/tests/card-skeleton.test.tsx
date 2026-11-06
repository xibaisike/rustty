// Card and Skeleton: token-class defaults plus consumer class merge.
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Card, CardContent, CardHeader, CardTitle } from "../src/components/card";
import { Skeleton } from "../src/components/skeleton";

describe("Card", () => {
  it("renders the elevated surface and its parts with slot markers", () => {
    const { container } = render(
      <Card data-testid="card">
        <CardHeader>
          <CardTitle>Sessions</CardTitle>
        </CardHeader>
        <CardContent>Nothing yet.</CardContent>
      </Card>,
    );

    const card = container.querySelector("[data-slot='card']")!;
    expect(card.className).toContain("oc-surface-elevated");
    expect(card.className).toContain("bg-card");
    expect(card.className).toContain("text-card-foreground");
    expect(container.querySelector("[data-slot='card-header']")).not.toBeNull();
    expect(container.querySelector("[data-slot='card-title']")!.textContent).toBe("Sessions");
    expect(container.querySelector("[data-slot='card-content']")).not.toBeNull();
  });

  it("lets a consumer class override a default utility instead of appending to it", () => {
    const { container } = render(<Card className="rounded-none p-0" />);
    const card = container.querySelector("[data-slot='card']")!;

    expect(card.className).toContain("rounded-none");
    expect(card.className).not.toContain("rounded-xl");
  });
});

describe("Skeleton", () => {
  it("renders a pulsing accent block", () => {
    const { container } = render(<Skeleton className="h-4 w-32" />);
    const skeleton = container.querySelector("[data-slot='skeleton']")!;

    expect(skeleton.className).toContain("animate-pulse");
    expect(skeleton.className).toContain("bg-accent");
    expect(skeleton.className).toContain("h-4");
  });

  it("resolves conflicting utilities in the consumer's favour", () => {
    const { container } = render(<Skeleton className="bg-muted" />);
    const cls = container.querySelector("[data-slot='skeleton']")!.className;

    expect(cls).toContain("bg-muted");
    expect(cls).not.toContain("bg-accent");
  });
});
