import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { getTheme, setMode } from "../../theme";
import {
  ControlCluster,
  ControlClusterActions,
} from "../components/shell/ControlCluster";

const peekTriggerHandlers = {
  onPointerEnter: () => {},
  onPointerLeave: () => {},
};

function stubBrowserApis() {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })),
  });
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
}

beforeEach(() => {
  stubBrowserApis();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ControlCluster", () => {
  test("hosts the sidebar toggle", () => {
    render(
      <ControlCluster
        sidebarOpen
        onToggleSidebar={() => {}}
        peekTriggerHandlers={peekTriggerHandlers}
      />,
    );
    const toggle = screen.getByRole("button", {
      name: "Toggle session sidebar",
    });
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  test("the toggle reports the sidebar state and actuates the seam", () => {
    const onToggleSidebar = vi.fn();
    const { rerender } = render(
      <ControlCluster
        sidebarOpen={false}
        onToggleSidebar={onToggleSidebar}
        peekTriggerHandlers={peekTriggerHandlers}
      />,
    );
    const toggle = screen.getByRole("button", {
      name: "Toggle session sidebar",
    });
    expect(toggle.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(toggle);
    expect(onToggleSidebar).toHaveBeenCalledTimes(1);

    rerender(
      <ControlCluster
        sidebarOpen
        onToggleSidebar={onToggleSidebar}
        peekTriggerHandlers={peekTriggerHandlers}
      />,
    );
    expect(toggle.getAttribute("aria-pressed")).toBe("true");
  });

  test("the settings control opens the settings dialog", () => {
    render(<ControlClusterActions />);
    const settings = screen.getByRole("button", { name: "Settings" });
    expect(settings.getAttribute("aria-haspopup")).toBe("dialog");
    fireEvent.click(settings);
    expect(screen.queryByRole("dialog")).not.toBeNull();
  });

  test("the new-terminal action is hosted with the rail controls", () => {
    render(<ControlClusterActions />);
    expect(screen.getByRole("button", { name: "New terminal" })).toBeTruthy();
  });

  test("the theme control flips the appearance mode", () => {
    const before = getTheme();
    try {
      render(<ControlClusterActions />);
      const label =
        before === "dark" ? "Switch to light theme" : "Switch to dark theme";
      fireEvent.click(screen.getByRole("button", { name: label }));
      expect(getTheme()).not.toBe(before);
      // The button now offers the flip back.
      expect(
        screen.getByRole("button", { name: `Switch to ${before} theme` }),
      ).toBeTruthy();
    } finally {
      setMode("system");
    }
  });
});
