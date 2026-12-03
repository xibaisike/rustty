import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
  getGeneralPreferences,
} from "../../../../../settings/general/store";
import { GeneralSection } from "../GeneralSection";

/** The app harness has no jest-dom matchers; read control values directly. */
function controlValue(label: string): string {
  return (screen.getByLabelText(label) as HTMLInputElement | HTMLSelectElement)
    .value;
}

beforeEach(() => {
  window.localStorage.clear();
  __resetGeneralForTests();
  h.platform.mockReset();
  h.platform.mockReturnValue("other");
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("GeneralSection", () => {
  it("shows the documented defaults", () => {
    render(<GeneralSection />);

    expect(controlValue("Style")).toBe("block");
    expect(controlValue("Weight")).toBe("normal");
    expect(controlValue("Size")).toBe("13");
    expect(controlValue("Line height")).toBe("1.2");
    expect(controlValue("Family")).toBe(DEFAULT_FONT_FAMILY);
    expect(
      screen
        .getByRole("switch", { name: "Blink" })
        .getAttribute("aria-checked"),
    ).toBe("false");
  });

  it("applies and persists a select change immediately", () => {
    render(<GeneralSection />);

    fireEvent.change(screen.getByLabelText("Style"), {
      target: { value: "bar" },
    });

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

  it("commits a valid size on Enter and snaps back on an out-of-range one", () => {
    render(<GeneralSection />);
    const size = screen.getByLabelText("Size");

    fireEvent.change(size, { target: { value: "16" } });
    fireEvent.keyDown(size, { key: "Enter" });
    expect(getGeneralPreferences().fontSize).toBe(16);

    fireEvent.change(size, { target: { value: "999" } });
    fireEvent.blur(size);
    expect(getGeneralPreferences().fontSize).toBe(16);
    expect((size as HTMLInputElement).value).toBe("16");
  });

  it("commits line height within its range", () => {
    render(<GeneralSection />);
    const lineHeight = screen.getByLabelText("Line height");

    fireEvent.change(lineHeight, { target: { value: "1.5" } });
    fireEvent.blur(lineHeight);
    expect(getGeneralPreferences().lineHeight).toBe(1.5);

    fireEvent.change(lineHeight, { target: { value: "0.5" } });
    fireEvent.blur(lineHeight);
    expect(getGeneralPreferences().lineHeight).toBe(1.5);
  });

  it("stores a numeric font weight", () => {
    render(<GeneralSection />);

    fireEvent.change(screen.getByLabelText("Weight"), {
      target: { value: "600" },
    });

    expect(getGeneralPreferences().fontWeight).toBe(600);
  });

  it("resets every value to the documented defaults", () => {
    render(<GeneralSection />);
    fireEvent.change(screen.getByLabelText("Style"), {
      target: { value: "underline" },
    });
    fireEvent.change(screen.getByLabelText("Size"), {
      target: { value: "20" },
    });
    fireEvent.blur(screen.getByLabelText("Size"));

    fireEvent.click(screen.getByRole("button", { name: "Reset to defaults" }));

    expect(getGeneralPreferences().cursorStyle).toBe("block");
    expect(getGeneralPreferences().fontSize).toBe(13);
    expect(controlValue("Style")).toBe("block");
    expect(controlValue("Size")).toBe("13");
  });

  it("shows no Save or Cancel action", () => {
    render(<GeneralSection />);
    expect(screen.queryByRole("button", { name: /save|cancel/i })).toBeNull();
  });

  it("shows the Option-key control on macOS and applies Sends Alt", () => {
    h.platform.mockReturnValue("mac");
    render(<GeneralSection />);

    const optionKey = screen.getByLabelText("Option key");
    // Shipped default: Option as Meta.
    expect((optionKey as HTMLSelectElement).value).toBe("alt");
    fireEvent.change(optionKey, { target: { value: "none" } });
    expect(getGeneralPreferences().macOptionIsMeta).toBe(false);
    fireEvent.change(optionKey, { target: { value: "alt" } });
    expect(getGeneralPreferences().macOptionIsMeta).toBe(true);
  });

  it("hides the Option-key control on Linux and Windows", () => {
    h.platform.mockReturnValue("other");
    render(<GeneralSection />);
    expect(screen.queryByLabelText("Option key")).toBeNull();
  });
});
