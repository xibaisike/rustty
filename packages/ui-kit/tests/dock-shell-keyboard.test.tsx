// Dock shell keyboard (change extract-dock-layout-into-ui-kit): the
// capture-phase listener routes the shell's chords to caller intents and
// drives the digit-hold order-number reveal.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  useDockShellKeyboard,
  type DockShellChord,
  type DockShellChordSet,
  type DockShellKeyboardIntents,
  type DockShellKeyboardOptions,
} from "../src/surfaces/dock/dock-shell-keyboard";

function chord(code: string, extra: Partial<DockShellChord> = {}): DockShellChord {
  return { code, ctrl: false, meta: false, alt: false, shift: false, ...extra };
}

const CHORDS: DockShellChordSet = {
  toggleSidebar: chord("KeyB", { ctrl: true }),
  toggleRightZone: chord("KeyJ", { ctrl: true }),
  activateSurface: Array.from({ length: 10 }, (_, index) =>
    chord(`Digit${(index + 1) % 10}`, { ctrl: true }),
  ),
};

function Harness({
  intents,
  options,
}: {
  intents: DockShellKeyboardIntents;
  options?: DockShellKeyboardOptions;
}) {
  const { revealOrderNumbers } = useDockShellKeyboard(CHORDS, intents, options);
  return <div data-testid="reveal">{String(revealOrderNumbers)}</div>;
}

const INTENTS = (): DockShellKeyboardIntents => ({
  onToggleSidebar: vi.fn(),
  onToggleRightZone: vi.fn(),
  onActivateSurface: vi.fn(),
});

afterEach(cleanup);

describe("useDockShellKeyboard", () => {
  it("routes each shell chord to its caller intent", () => {
    const intents = INTENTS();
    render(<Harness intents={intents} />);

    fireEvent.keyDown(window, { code: "KeyB", key: "b", ctrlKey: true });
    expect(intents.onToggleSidebar).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { code: "KeyJ", key: "j", ctrlKey: true });
    expect(intents.onToggleRightZone).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(window, { code: "Digit3", key: "3", ctrlKey: true });
    expect(intents.onActivateSurface).toHaveBeenCalledWith(3);

    // A non-matching chord (Cmd+1 on a Ctrl binding) goes nowhere.
    fireEvent.keyDown(window, { code: "Digit1", key: "1", metaKey: true });
    expect(intents.onActivateSurface).toHaveBeenCalledTimes(1);
  });

  it("reveals order numbers after a held modifier and a digit consumes them", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      const intents = INTENTS();
      render(<Harness intents={intents} />);

      fireEvent.keyDown(window, { code: "ControlLeft", key: "Control", ctrlKey: true });
      act(() => vi.advanceTimersByTime(499));
      expect(screen.getByTestId("reveal").textContent).toBe("false");
      act(() => vi.advanceTimersByTime(1));
      expect(screen.getByTestId("reveal").textContent).toBe("true");

      fireEvent.keyDown(window, { code: "Digit1", key: "1", ctrlKey: true });
      expect(intents.onActivateSurface).toHaveBeenCalledWith(1);
      expect(screen.getByTestId("reveal").textContent).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides the reveal when the last modifier goes up", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      render(<Harness intents={INTENTS()} />);
      fireEvent.keyDown(window, { code: "ControlLeft", key: "Control", ctrlKey: true });
      act(() => vi.advanceTimersByTime(500));
      expect(screen.getByTestId("reveal").textContent).toBe("true");

      fireEvent.keyUp(window, { code: "ControlLeft", key: "Control", ctrlKey: true });
      expect(screen.getByTestId("reveal").textContent).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("cancels the pending reveal when the window blurs", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    try {
      render(<Harness intents={INTENTS()} />);
      fireEvent.keyDown(window, { code: "ControlLeft", key: "Control", ctrlKey: true });
      fireEvent.blur(window);
      act(() => vi.advanceTimersByTime(500));
      expect(screen.getByTestId("reveal").textContent).toBe("false");
    } finally {
      vi.useRealTimers();
    }
  });

  it("an enabled predicate gates matching without gating modifier tracking", () => {
    let enabled = false;
    const intents = INTENTS();
    render(<Harness intents={intents} options={{ enabled: () => enabled }} />);

    fireEvent.keyDown(window, { code: "KeyB", key: "b", ctrlKey: true });
    expect(intents.onToggleSidebar).not.toHaveBeenCalled();

    enabled = true;
    fireEvent.keyDown(window, { code: "KeyB", key: "b", ctrlKey: true });
    expect(intents.onToggleSidebar).toHaveBeenCalledTimes(1);
  });
});