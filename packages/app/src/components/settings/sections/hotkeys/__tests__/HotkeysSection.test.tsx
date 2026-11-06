import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { __resetHotkeysForTests, getChord } from "../../../../../hotkeys/store";
import { HotkeysSection } from "../HotkeysSection";

function press(init: KeyboardEventInit): void {
  fireEvent.keyDown(window, init);
}

function row(action: string): HTMLElement {
  return screen.getByTestId(`hotkey-row-${action}`);
}

describe("HotkeysSection", () => {
  beforeEach(() => {
    __resetHotkeysForTests();
  });

  afterEach(() => {
    cleanup();
  });

  test("records a chord and shows it in the current column", () => {
    render(<HotkeysSection />);
    expect(row("sidebar.toggle").textContent).toContain("Ctrl+B");

    fireEvent.click(
      screen.getByRole("button", { name: "Change Toggle sidebar" }),
    );
    expect(row("sidebar.toggle").textContent).toContain("Press a shortcut");

    press({ code: "KeyK", key: "k", ctrlKey: true, altKey: true });

    expect(row("sidebar.toggle").textContent).toContain("Ctrl+Alt+K");
    expect(getChord("sidebar.toggle")).toEqual({
      code: "KeyK",
      meta: false,
      ctrl: true,
      alt: true,
      shift: false,
    });
  });

  test("refuses a chord owned by another action and names it", () => {
    render(<HotkeysSection />);
    fireEvent.click(
      screen.getByRole("button", { name: "Change Toggle right zone" }),
    );

    press({ code: "KeyB", key: "b", ctrlKey: true });

    expect(screen.getByRole("alert").textContent).toContain("Toggle sidebar");
    expect(row("zone.right.toggle").textContent).toContain("Ctrl+J");
    expect(getChord("zone.right.toggle").code).toBe("KeyJ");
  });

  test("a bare modifier keeps recording and explains why", () => {
    render(<HotkeysSection />);
    fireEvent.click(
      screen.getByRole("button", { name: "Change Toggle sidebar" }),
    );

    press({ code: "ShiftLeft", key: "Shift", shiftKey: true });

    expect(screen.getByRole("alert").textContent).toContain("Keep holding");
    expect(row("sidebar.toggle").textContent).toContain("Press a shortcut");
    expect(getChord("sidebar.toggle").code).toBe("KeyB");
  });

  test("Escape cancels recording without changing the binding", () => {
    render(<HotkeysSection />);
    fireEvent.click(
      screen.getByRole("button", { name: "Change Toggle sidebar" }),
    );
    press({ code: "Escape", key: "Escape" });

    expect(row("sidebar.toggle").textContent).toContain("Ctrl+B");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("Reset restores one action; Reset all restores every action", () => {
    render(<HotkeysSection />);
    fireEvent.click(
      screen.getByRole("button", { name: "Change Toggle sidebar" }),
    );
    press({ code: "KeyK", key: "k", ctrlKey: true });
    fireEvent.click(
      screen.getByRole("button", { name: "Change Toggle right zone" }),
    );
    press({ code: "KeyL", key: "l", ctrlKey: true });

    fireEvent.click(
      screen.getByRole("button", { name: "Reset Toggle sidebar" }),
    );
    expect(row("sidebar.toggle").textContent).toContain("Ctrl+B");
    expect(row("zone.right.toggle").textContent).toContain("Ctrl+L");

    fireEvent.click(
      screen.getByRole("button", { name: "Reset all shortcuts" }),
    );
    expect(row("zone.right.toggle").textContent).toContain("Ctrl+J");
  });
});
