// Mobile branch of NumberInput (change add-ui-kit task 4.4): the device seam
// (design.md Decision 3) is stubbed here to exercise the touch layout, which
// the desktop test file cannot reach.
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";

const device = vi.hoisted(() => ({ mobile: true }));

vi.mock("../src/lib/device", async () => {
  const info = () => ({
    isMobile: device.mobile,
    isTablet: false,
    isDesktop: !device.mobile,
    deviceType: device.mobile ? ("mobile" as const) : ("desktop" as const),
    screenWidth: device.mobile ? 390 : 1024,
    hasTouchInput: device.mobile,
  });
  const React = await import("react");
  return { getDeviceInfo: info, useDeviceInfo: () => React.useMemo(info, []) };
});

const { NumberInput } = await import("../src/components/number-input");

beforeEach(() => {
  device.mobile = true;
});

describe("NumberInput (mobile)", () => {
  test("renders touch steppers around a live value region", () => {
    const recorded: number[] = [];
    render(<NumberInput value={3} onValueChange={(v) => recorded.push(v)} min={0} max={5} step={1} />);

    expect(screen.getByRole("button", { name: "Decrease value" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Increase value" })).toBeInTheDocument();
    expect(document.querySelector('[aria-live="polite"]')!.textContent).toBe("3");
  });

  test("a tap commits one step change", () => {
    const recorded: number[] = [];
    render(<NumberInput value={3} onValueChange={(v) => recorded.push(v)} min={0} max={5} step={1} />);

    fireEvent.click(screen.getByRole("button", { name: "Increase value" }));

    expect(recorded).toEqual([4]);
  });

  test("a touch followed by the synthetic click still commits once", () => {
    const recorded: number[] = [];
    render(<NumberInput value={3} onValueChange={(v) => recorded.push(v)} min={0} max={5} step={1} />);
    const increase = screen.getByRole("button", { name: "Increase value" });

    fireEvent.touchStart(increase);
    fireEvent.click(increase);

    expect(recorded).toEqual([4]);
  });

  test("bounds disable the matching stepper", () => {
    render(<NumberInput value={5} onValueChange={() => {}} min={0} max={5} step={1} />);

    expect(screen.getByRole("button", { name: "Increase value" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Decrease value" })).toBeEnabled();
  });

  test("an unset value reads the empty label, not a number", () => {
    render(<NumberInput onValueChange={() => {}} emptyLabel="—" />);

    expect(document.querySelector('[aria-live="polite"]')!.textContent).toBe("—");
  });

  test("the desktop layout returns once the device is not mobile", () => {
    device.mobile = false;
    render(<NumberInput value={3} onValueChange={() => {}} />);

    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });
});
