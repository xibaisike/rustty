import { cleanup, render, screen, fireEvent } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { FindBar } from "../FindBar";
import type { FindBarState } from "../xterm/searchController";

const baseState: FindBarState = {
  open: true,
  focusRequest: 0,
  searching: false,
  activeIndex: 0,
  total: 47,
  truncated: false,
};

function setup(state: Partial<FindBarState> = {}) {
  const callbacks = {
    onQueryChange: vi.fn(),
    onNext: vi.fn(),
    onPrev: vi.fn(),
    onClose: vi.fn(),
  };
  const utils = render(<FindBar state={{ ...baseState, ...state }} {...callbacks} />);
  return { ...callbacks, ...utils };
}

afterEach(cleanup);

describe("FindBar", () => {
  test("renders nothing when closed", () => {
    const { container } = setup({ open: false });
    expect(container.firstChild).toBeNull();
  });

  test("typing forwards query + options to the controller", () => {
    const { onQueryChange } = setup();
    fireEvent.change(screen.getByPlaceholderText("Find in history"), {
      target: { value: "err" },
    });
    expect(onQueryChange).toHaveBeenLastCalledWith("err", {
      caseSensitive: false,
      wholeWord: false,
      regex: false,
    });
  });

  test("option toggles mark pressed state and re-emit the query", () => {
    const { onQueryChange } = setup();
    fireEvent.click(screen.getByTitle("Match case"));
    expect(screen.getByTitle("Match case").getAttribute("aria-pressed")).toBe(
      "true",
    );
    expect(onQueryChange).toHaveBeenLastCalledWith("", {
      caseSensitive: true,
      wholeWord: false,
      regex: false,
    });
    fireEvent.click(screen.getByTitle("Use regular expression"));
    expect(onQueryChange).toHaveBeenLastCalledWith("", {
      caseSensitive: true,
      wholeWord: false,
      regex: true,
    });
  });

  test("counter shows position/total and the truncated marker", () => {
    setup({ activeIndex: 2, total: 47, truncated: true });
    expect(screen.getByText("3/47+")).toBeTruthy();
  });

  test("zero results state", () => {
    setup({ total: 0, activeIndex: -1 });
    expect(screen.getByText("No results")).toBeTruthy();
  });

  test("invalid regex state shows the error instead of the counter", () => {
    setup({ error: "invalid-regex", total: 0, activeIndex: -1 });
    expect(screen.getByText("Invalid pattern")).toBeTruthy();
    expect(screen.queryByText("No results")).toBeNull();
  });

  test("Enter / Shift+Enter navigate, Escape closes", () => {
    const { onNext, onPrev, onClose } = setup();
    const input = screen.getByPlaceholderText("Find in history");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onNext).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "Enter", shiftKey: true });
    expect(onPrev).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("navigation buttons disable when there are no results", () => {
    const { onNext, onPrev } = setup({ total: 0, activeIndex: -1 });
    const prev = screen.getByTitle("Previous match (Shift+Enter)");
    const next = screen.getByTitle("Next match (Enter)");
    expect((prev as HTMLButtonElement).disabled).toBe(true);
    expect((next as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(prev);
    fireEvent.click(next);
    expect(onNext).not.toHaveBeenCalled();
    expect(onPrev).not.toHaveBeenCalled();
  });

  test("close button calls onClose", () => {
    const { onClose } = setup();
    fireEvent.click(screen.getByTitle("Close (Escape)"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test("opening the bar focuses and selects the input; focusRequest refocuses", () => {
    const callbacks = {
      onQueryChange: vi.fn(),
      onNext: vi.fn(),
      onPrev: vi.fn(),
      onClose: vi.fn(),
    };
    const { rerender } = render(
      <FindBar state={{ ...baseState, open: true, focusRequest: 1 }} {...callbacks} />,
    );
    const input = screen.getByPlaceholderText("Find in history") as HTMLInputElement;
    expect(document.activeElement).toBe(input);
    document.body.focus();
    rerender(
      <FindBar state={{ ...baseState, open: true, focusRequest: 2 }} {...callbacks} />,
    );
    expect(document.activeElement).toBe(input);
    vi.restoreAllMocks();
  });
});
