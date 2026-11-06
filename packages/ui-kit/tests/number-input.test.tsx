// Ported from openchamber/packages/ui/src/components/ui/number-input.test.tsx
// (bun:test + hand-rolled DOM stub -> vitest + jsdom). Same regression
// contract: the stepper must not read a stale `value` prop when clicks arrive
// before the controlled parent round-trips (upstream issue #2053).
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import { NumberInput } from "../src/components/number-input";

const DECREASE = { name: "Decrease value" };
const INCREASE = { name: "Increase value" };

function mountControlled(initial: number, props: { min?: number; max?: number; step?: number; deferExternalValueWhileFocused?: boolean } = {}) {
  const recorded: number[] = [];
  const view = render(<NumberInput value={initial} onValueChange={(v) => recorded.push(v)} {...props} />);

  return {
    view,
    recorded,
    decrease: () => screen.getByRole("button", DECREASE),
    increase: () => screen.getByRole("button", INCREASE),
    input: () => screen.getByRole("textbox") as HTMLInputElement,
    // Simulates the parent's round-trip: a new `value` prop arrives.
    withValue: (next: number) => view.rerender(<NumberInput value={next} onValueChange={(v) => recorded.push(v)} {...props} />),
  };
}

describe("NumberInput rapid-click stepper", () => {
  test("markup: decrease and increase buttons render with correct aria-labels", () => {
    mountControlled(10);

    expect(screen.getByRole("button", DECREASE)).toBeInTheDocument();
    expect(screen.getByRole("button", INCREASE)).toBeInTheDocument();
  });

  test("rapid `-` then `+` settles to the start value (post-fix contract)", () => {
    const h = mountControlled(10);

    fireEvent.click(h.decrease());
    fireEvent.click(h.increase());

    expect(h.recorded).toEqual([9, 10]);
  });

  test("rapid `+` then `-` settles to the start value (post-fix contract)", () => {
    const h = mountControlled(10);

    fireEvent.click(h.increase());
    fireEvent.click(h.decrease());

    expect(h.recorded).toEqual([11, 10]);
  });

  test("sustained 6-click alternation settles to the start value (no drift)", () => {
    const h = mountControlled(10);

    for (let i = 0; i < 3; i++) {
      fireEvent.click(h.decrease());
      fireEvent.click(h.increase());
    }

    expect(h.recorded).toHaveLength(6);
    expect(h.recorded.at(-1)).toBe(10);
  });

  test("sequential clicks with a re-render between them settle correctly", () => {
    const h = mountControlled(10);

    fireEvent.click(h.decrease());
    h.withValue(9);
    fireEvent.click(h.increase());

    expect(h.recorded).toEqual([9, 10]);
  });

  test("clamp at min: decrease button is rendered as disabled at the lower bound", () => {
    const h = mountControlled(5, { min: 5, max: 9 });

    expect(h.decrease()).toBeDisabled();
    expect(h.increase()).toBeEnabled();
  });

  test("typed-then-stepper uses the typed base (post-fix contract)", () => {
    const h = mountControlled(10);

    fireEvent.change(h.input(), { target: { value: "7" } });
    h.withValue(7); // the parent's round-trip lands before the next click
    fireEvent.click(h.increase());

    expect(h.recorded).toEqual([7, 8]);
    // Fully controlled: the field shows the parent's value once it lands.
    expect(h.input().value).toBe("7");
    h.withValue(8);
    expect(h.input().value).toBe("8");
  });

  test("focused draft survives a parent rerender with the previous value until blur", () => {
    const h = mountControlled(10, { deferExternalValueWhileFocused: true });

    h.input().focus();
    fireEvent.change(h.input(), { target: { value: "12" } });
    h.withValue(10);

    expect(h.input().value).toBe("12");
    expect(h.recorded).toEqual([]);

    fireEvent.blur(h.input());

    expect(h.recorded).toEqual([12]);
  });

  test("focused draft commits once when Enter settles it", () => {
    const h = mountControlled(10, { deferExternalValueWhileFocused: true });

    h.input().focus();
    fireEvent.change(h.input(), { target: { value: "14" } });
    fireEvent.keyDown(h.input(), { key: "Enter" });

    expect(h.recorded).toEqual([14]);
  });

  test("typed value below min is clamped on blur and the stepper respects the clamped base", () => {
    const h = mountControlled(10, { min: 5, max: 20, step: 1 });

    h.input().focus();
    fireEvent.change(h.input(), { target: { value: "1" } });
    fireEvent.blur(h.input());

    expect(h.recorded.at(-1)).toBe(5);
    expect(h.input().value).toBe("5");

    h.withValue(5);
    expect(h.decrease()).toBeDisabled();
    fireEvent.click(h.increase());
    expect(h.recorded.at(-1)).toBe(6);
  });

  test("normalizes committed values to the step's decimals", () => {
    const h = mountControlled(0.1, { step: 0.01 });

    fireEvent.click(h.increase());

    expect(h.recorded).toEqual([0.11]);
  });

  test("an emptied field clears through onClear instead of restoring the value", () => {
    const onClear = vi.fn();
    const recorded: number[] = [];
    render(<NumberInput value={3} onValueChange={(v) => recorded.push(v)} onClear={onClear} />);

    fireEvent.change(screen.getByRole("textbox"), { target: { value: "" } });

    expect(onClear).toHaveBeenCalledTimes(1);
    expect(recorded).toEqual([]);
  });

  test("user keyboard activation reaches the stepper", async () => {
    const user = userEvent.setup();
    const h = mountControlled(4);

    await user.click(h.increase());

    expect(h.recorded).toEqual([5]);
  });
});
