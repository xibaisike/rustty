// Slot composition (spec: "Primitive API and Behavior Parity" / "Slot
// composition renders the child element").
import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Slot } from "../src/components/slot";

describe("Slot", () => {
  it("renders the child element with the slot's styles merged onto it", () => {
    const { container } = render(
      <Slot className="text-lg" data-slot="slot-host">
        <a href="/docs" className="underline">
          docs
        </a>
      </Slot>,
    );

    const anchor = container.querySelector("a")!;
    expect(anchor.getAttribute("href")).toBe("/docs");
    expect(anchor.getAttribute("class")).toBe("underline text-lg");
    expect(anchor.getAttribute("data-slot")).toBe("slot-host");
  });

  it("keeps both handlers when child and slot provide one", () => {
    const fromChild = vi.fn();
    const fromSlot = vi.fn();

    const { container } = render(
      <Slot onClick={fromSlot}>
        <button type="button" onClick={fromChild} />
      </Slot>,
    );

    (container.querySelector("button") as HTMLButtonElement).click();

    expect(fromChild).toHaveBeenCalledTimes(1);
    expect(fromSlot).toHaveBeenCalledTimes(1);
  });

  it("merges style objects with the slot winning", () => {
    const { container } = render(
      <Slot style={{ color: "red", opacity: 0.5 }}>
        <div style={{ color: "blue" }} />
      </Slot>,
    );

    const div = container.querySelector("div")!;
    expect(div.style.color).toBe("red");
    expect(div.style.opacity).toBe("0.5");
  });

  it("forwards a ref to the child element", () => {
    const ref = vi.fn();
    render(
      <Slot ref={ref}>
        <span />
      </Slot>,
    );
    expect(ref).toHaveBeenCalled();
  });

  it("renders nothing when the child is not an element", () => {
    const { container } = render(<Slot className="x">text</Slot>);
    expect(container.firstChild).toBeNull();
  });
});
