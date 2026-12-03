import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ platform: vi.fn() }));

vi.mock("../../../../../hotkeys/types", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../../../../hotkeys/types")>();
  return { ...actual, detectPlatform: () => h.platform() };
});

import {
  __resetGeneralForTests,
  DEFAULT_FONT_FAMILY,
  FONT_SIZE_MAX,
  getGeneralPreferences,
  LINE_HEIGHT_MIN,
} from "../../../../../settings/general/store";
import { GeneralSection } from "../GeneralSection";

/** The app harness has no jest-dom matchers; read control values directly. */
function controlValue(label: string): string {
  return (screen.getByLabelText(label) as HTMLInputElement).value;
}

/** The kit Select renders a combobox button; its text is the chosen label. */
function selectLabel(label: string): string {
  return screen.getByLabelText(label).textContent ?? "";
}

async function chooseOption(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
  option: string,
) {
  await user.click(screen.getByLabelText(label));
  await user.click(await screen.findByRole("option", { name: option }));
}

beforeEach(() => {
  window.localStorage.clear();
  __resetGeneralForTests();
  h.platform.mockReset();
  h.platform.mockReturnValue("other");
  // jsdom lacks the observers/scrolling the kit popup measures through.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = () => {};
  }
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

describe("GeneralSection", () => {
  it("shows the documented defaults", () => {
    render(<GeneralSection />);

    expect(selectLabel("Style")).toBe("Block");
    expect(selectLabel("Weight")).toBe("Normal");
    expect(controlValue("Size")).toBe("13");
    expect(controlValue("Line height")).toBe("1.2");
    expect(controlValue("Family")).toBe(DEFAULT_FONT_FAMILY);
    expect(
      screen
        .getByRole("switch", { name: "Blink" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("applies and persists a select change immediately", async () => {
    const user = userEvent.setup();
    render(<GeneralSection />);

    await chooseOption(user, "Style", "Bar");

    expect(getGeneralPreferences().cursorStyle).toBe("bar");
    const stored = JSON.parse(
      window.localStorage.getItem("ttyx-general") as string,
    );
    expect(stored.data.cursorStyle).toBe("bar");
  });

  it("toggles blink through the switch", () => {
    render(<GeneralSection />);

    fireEvent.click(screen.getByRole("switch", { name: "Blink" }));

    expect(getGeneralPreferences().cursorBlink).toBe(true);
    expect(
      screen
        .getByRole("switch", { name: "Blink" })
        .getAttribute("aria-checked"),
    ).toBe("true");
  });

  it("commits a font family on blur and rejects an empty one", () => {
    render(<GeneralSection />);
    const family = screen.getByLabelText("Family");

    fireEvent.change(family, { target: { value: "Fira Code, monospace" } });
    // Not committed while typing.
    expect(getGeneralPreferences().fontFamily).toBe(DEFAULT_FONT_FAMILY);
    fireEvent.blur(family);
    expect(getGeneralPreferences().fontFamily).toBe("Fira Code, monospace");

    fireEvent.change(family, { target: { value: "   " } });
    fireEvent.blur(family);
    expect(getGeneralPreferences().fontFamily).toBe("Fira Code, monospace");
    expect((family as HTMLInputElement).value).toBe("Fira Code, monospace");
  });

  it("commits a valid size on Enter and clamps an out-of-range one", () => {
    render(<GeneralSection />);
    const size = screen.getByLabelText("Size");

    fireEvent.change(size, { target: { value: "16" } });
    // Not committed while typing.
    expect(getGeneralPreferences().fontSize).toBe(13);
    fireEvent.keyDown(size, { key: "Enter" });
    expect(getGeneralPreferences().fontSize).toBe(16);

    fireEvent.change(size, { target: { value: "999" } });
    fireEvent.blur(size);
    expect(getGeneralPreferences().fontSize).toBe(FONT_SIZE_MAX);
    expect((size as HTMLInputElement).value).toBe(String(FONT_SIZE_MAX));
  });

  it("steps the size with the stepper buttons", () => {
    render(<GeneralSection />);
    const [increaseSize] = screen.getAllByLabelText("Increase value");
    const [decreaseSize] = screen.getAllByLabelText("Decrease value");

    fireEvent.click(increaseSize);
    expect(getGeneralPreferences().fontSize).toBe(14);
    fireEvent.click(decreaseSize);
    expect(getGeneralPreferences().fontSize).toBe(13);
  });

  it("commits line height within its range and clamps below it", () => {
    render(<GeneralSection />);
    const lineHeight = screen.getByLabelText("Line height");

    fireEvent.change(lineHeight, { target: { value: "1.5" } });
    fireEvent.blur(lineHeight);
    expect(getGeneralPreferences().lineHeight).toBe(1.5);

    fireEvent.change(lineHeight, { target: { value: "0.5" } });
    fireEvent.blur(lineHeight);
    expect(getGeneralPreferences().lineHeight).toBe(LINE_HEIGHT_MIN);
  });

  it("stores a numeric font weight", async () => {
    const user = userEvent.setup();
    render(<GeneralSection />);

    await chooseOption(user, "Weight", "600");

    expect(getGeneralPreferences().fontWeight).toBe(600);
  });

  it("resets every value to the documented defaults", async () => {
    const user = userEvent.setup();
    render(<GeneralSection />);
    await chooseOption(user, "Style", "Underline");
    fireEvent.change(screen.getByLabelText("Size"), {
      target: { value: "20" },
    });
    fireEvent.blur(screen.getByLabelText("Size"));

    fireEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));

    expect(getGeneralPreferences().cursorStyle).toBe("block");
    expect(getGeneralPreferences().fontSize).toBe(13);
    expect(selectLabel("Style")).toBe("Block");
    expect(controlValue("Size")).toBe("13");
  });

  it("shows no Save or Cancel action", () => {
    render(<GeneralSection />);
    expect(screen.queryByRole("button", { name: /save|cancel/i })).toBeNull();
  });

  it("shows the Option-key control on macOS and applies Sends Alt", async () => {
    h.platform.mockReturnValue("mac");
    const user = userEvent.setup();
    render(<GeneralSection />);

    // Shipped default: Option as Meta.
    expect(selectLabel("Option key")).toBe("Sends Alt");
    await chooseOption(user, "Option key", "None");
    expect(getGeneralPreferences().macOptionIsMeta).toBe(false);
    await chooseOption(user, "Option key", "Sends Alt");
    expect(getGeneralPreferences().macOptionIsMeta).toBe(true);
  });

  it("hides the Option-key control on Linux and Windows", () => {
    h.platform.mockReturnValue("other");
    render(<GeneralSection />);
    expect(screen.queryByLabelText("Option key")).toBeNull();
  });
});
