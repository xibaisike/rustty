// Ported from openchamber/packages/ui/src/components/ui/sonner.test.tsx
// (bun:test + happy-dom -> vitest + jsdom), plus the direction seam.
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { toast } from "sonner";

import { UiKitProvider } from "../src/i18n";
import { Toaster } from "../src/components/sonner";

const settle = async () => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
};

beforeEach(() => {
  toast.dismiss();
});

afterEach(() => {
  toast.dismiss();
  cleanup();
  document.documentElement.classList.remove("dark");
});

describe("Toaster", () => {
  test("pins toast elevation without querying the document on unrelated DOM changes", async () => {
    render(<Toaster />);
    await settle();

    const documentQueries = vi.spyOn(document, "querySelectorAll");

    await act(async () => {
      toast("Saved");
    });
    await settle();

    const toastElement = document.querySelector<HTMLElement>("[data-sonner-toast]");
    expect(toastElement).not.toBeNull();
    expect(toastElement!.style.getPropertyPriority("box-shadow")).toBe("important");
    expect(toastElement!.style.getPropertyPriority("outline")).toBe("important");
    expect(toastElement!.getAttribute("tabindex")).toBe("-1");

    // What streaming does to the rest of the app: DOM writes outside the toaster.
    // Sonner itself may query while it shows a toast; only what follows counts.
    const queriesBefore = documentQueries.mock.calls.length;
    const transcript = document.createElement("div");
    document.body.append(transcript);
    for (let index = 0; index < 20; index += 1) {
      const token = document.createElement("span");
      token.textContent = `token ${index}`;
      transcript.append(token);
      transcript.setAttribute("style", `height: ${index}px`);
    }
    await settle();

    expect(documentQueries.mock.calls.length).toBe(queriesBefore);
    documentQueries.mockRestore();
  });

  test("takes the surface and radius tokens rather than a sonner default palette", async () => {
    render(<Toaster />);
    await act(async () => {
      toast.error("Disconnected");
    });
    await settle();

    const toastElement = document.querySelector<HTMLElement>("[data-sonner-toast]")!;
    expect(toastElement.className).toContain("oc-surface-elevated");
    expect(toastElement.style.borderRadius).toBe("var(--radius-xl)");
    expect(toastElement.style.getPropertyValue("background-color")).toBe("var(--surface-elevated)");
  });

  test("follows the document theme class", async () => {
    const { rerender } = render(<Toaster />);
    await act(async () => {
      toast("First");
    });
    await settle();
    expect(document.querySelector("[data-sonner-toaster]")!.getAttribute("dir")).toBe("ltr");
    expect(document.querySelector("[data-sonner-toaster]")!.getAttribute("data-x-position")).toBe("right");

    document.documentElement.classList.add("dark");
    rerender(<Toaster />);
    await settle();

    await waitFor(() => expect(document.querySelector("[data-sonner-toaster]")!.getAttribute("data-sonner-theme")).toBe("dark"));
    const shadow = document.querySelector<HTMLElement>("[data-sonner-toast]")?.style.getPropertyValue("box-shadow") ?? "";
    expect(shadow).toContain("rgba(255,255,255,0.12)");
  });

  test("mirrors the corner and the text direction for a right-to-left kit", async () => {
    render(
      <UiKitProvider direction="rtl">
        <Toaster position="bottom-right" />
      </UiKitProvider>,
    );
    await act(async () => {
      toast("Saved");
    });
    await settle();

    const section = document.querySelector<HTMLElement>("[data-sonner-toaster]")!;
    expect(section.getAttribute("dir")).toBe("rtl");
    expect(section.getAttribute("data-x-position")).toBe("left");
  });
});
